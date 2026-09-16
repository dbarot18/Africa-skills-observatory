import {accessIssue} from './access';
import {isEvidencePage,type CompanyFact,type CompanyProfile} from './company-profile';
import {normalizedName} from './validation';
import type {Observation} from './types';
/** Reuse already captured relevant company pages. Extract contact candidates,
 * never contact directory operators or infer unpublished employee details. */
export function businessContacts(profile:CompanyProfile,observations:Observation[]):CompanyFact[]{
  const facts:CompanyFact[]=[];const seen=new Set<string>();
  const approvedDomains=new Set(profile.facts.filter(f=>f.field==='official_website').flatMap(f=>{try{return [new URL(f.value).hostname.replace(/^www\./,'').toLowerCase()]}catch{return []}}));
  const words=normalizedName(profile.name.split('(')[0]).split(' ').filter(w=>!['the','limited','ltd','plc','inc','llc','company','co'].includes(w));
  const first=words.find(w=>w.length>=3),acronym=words.map(w=>w[0]).join('');
  const relevant=new Set(profile.facts.filter(f=>['description','industry','legal_name','official_website'].includes(f.field)).map(f=>f.observationId));
  for(const o of observations){
    if(!relevant.has(o.id)||!o.screenshot||!isEvidencePage(o.url)||accessIssue(o.text))continue;
    const domain=new URL(o.url).hostname.replace(/^www\./,'').toLowerCase();
    const brand=domain.split('.')[0].replace(/^the/,'');
    if(!approvedDomains.has(domain)&&!(first&&brand.startsWith(first))&&!(acronym.length>=3&&brand.startsWith(acronym)))continue;
    const add=(field:'email'|'phone',value:string,at:number)=>{
      const key=field+':'+(field==='phone'?value.replace(/\D/g,''):value.toLowerCase());if(seen.has(key))return;seen.add(key);
      facts.push({field,value,observationId:o.id,quote:o.text.slice(Math.max(0,at-60),Math.min(o.text.length,at+value.length+80))});
    };
    for(const m of o.text.matchAll(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi)){
      const emailDomain=m[0].split('@')[1].toLowerCase();
      // A directory's own support address must not be assigned to the listed company.
      if(emailDomain!==domain)continue;add('email',m[0],m.index!);
    }
    // Only extract labelled business telephone numbers from a page that also
    // exposes a same-domain business email; other numbers remain manual evidence.
    if(!facts.some(f=>f.field==='email'&&f.observationId===o.id))continue;
    for(const m of o.text.matchAll(/(?:\+\d|0\d)[\d ()-]{6,}\d/g)){
      const digits=m[0].replace(/\D/g,'');if(digits.length<9||digits.length>15)continue;
      const before=o.text.slice(Math.max(0,m.index!-45),m.index!);
      if(!/\b(phone|tel|call|whatsapp|mobile|telephone|contact)(?:\s+(?:us|on|number|no\.?)){0,2}[\s:：().-]{0,12}$/i.test(before))continue;
      add('phone',m[0].trim(),m.index!);
    }
  }
  return facts;
}
