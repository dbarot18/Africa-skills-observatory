import type { ToolSchema } from '../model/client';
import { FIELDS } from './prompt';

const quoted = (description: string) => ({ type: 'string', description });

export const TOOLS: ToolSchema[] = [
  {
    type: 'function',
    function: {
      name: 'search',
      description: 'Run a web search to discover links. Bing and DuckDuckGo only; Google is unavailable. Results are for discovery and can never support a fact.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search terms. Quote the company name and include the country.' },
          engine: { type: 'string', enum: ['bing', 'duckduckgo'], description: 'Defaults to bing. Switch if one blocks you.' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'navigate',
      description: 'Open a URL that appeared as a link on a page you already observed. Inventing a URL will fail.',
      parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_page',
      description: 'Re-read the current page, optionally further down. Use when the text you need was cut off.',
      parameters: {
        type: 'object',
        properties: { scroll: { type: 'integer', description: 'Pixels to scroll down before reading. 0 re-reads from the top.' } },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'look_at_screenshot',
      description: 'Look at the current page as an image. Use only when the extracted text is missing something visible, such as contact details rendered inside a graphic.',
      parameters: {
        type: 'object',
        properties: { question: { type: 'string', description: 'What to look for in the image.' } },
        required: ['question'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_register',
      description: "Type a company name into the search box of the page you are on and submit it. Use this on the official companies register: registers are search forms, so opening one shows you nothing until you search it. Only the name you pass is typed.",
      parameters: {
        type: 'object',
        properties: { name: { type: 'string', description: 'The company name to look up. Try a shorter form if the full name returns nothing.' } },
        required: ['name'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'click',
      description: 'Click the link, button or table row whose visible text contains this text — for example a search result naming the company. Use the text you can actually see on the page.',
      parameters: {
        type: 'object',
        properties: { text: { type: 'string', description: 'Visible text of the thing to click.' } },
        required: ['text'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'click_at',
      description: 'Click an exact point on the screenshot. Use this only when click-by-text failed or the control has no text — an icon, a canvas, a custom widget. Call look_at_screenshot first: the viewport is 1280x800 and the origin is the top-left.',
      parameters: {
        type: 'object',
        properties: {
          x: { type: 'integer', description: 'Pixels from the left edge, 0-1279.' },
          y: { type: 'integer', description: 'Pixels from the top edge, 0-799.' },
          expect: { type: 'string', description: 'What you believe is at that point, e.g. "the green search magnifier". Checked against the page before clicking.' },
        },
        required: ['x', 'y', 'expect'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'type_text',
      description: 'Type into whatever is currently focused — usually a field you have just clicked with click_at. Only a company name or a search term; never credentials or personal details.',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'The text to type.' },
          submit: { type: 'boolean', description: 'Press Enter afterwards. Default false.' },
        },
        required: ['text'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'scroll_page',
      description: 'Scroll the page to bring more into view before taking a screenshot.',
      parameters: {
        type: 'object',
        properties: {
          direction: { type: 'string', enum: ['down', 'up'] },
          amount: { type: 'integer', description: 'Pixels, up to 2000. Default 600.' },
        },
        required: ['direction'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'finish_company_profile',
      description: 'Submit the profile of the hiring company. Every fact and risk needs a verbatim quote and the observation id of the page it came from.',
      parameters: {
        type: 'object',
        properties: {
          facts: {
            type: 'array',
            description: "Only fields an observed page actually stated. Omit anything unevidenced. "
              + "Before you finish, re-read the pages you captured for firmographics and include every one "
              + "that is written down: employee_count or company_size_band (a LinkedIn company page almost "
              + "always shows a band such as '1,001-5,000 employees'), founded_year, revenue, company_type, "
              + "business_model, parent_company, technologies, funding_total, last_funding, certifications. "
              + "These are the fields a buyer asks for, and leaving them out when the page states them "
              + "wastes the capture. Never estimate one. "
              + "The 'address' field must be an address in THIS COMPANY'S OWN COUNTRY. A multinational's "
              + "About page shows its global headquarters, which is a different place in a different "
              + "country; submitting it as 'address' asserts a local presence that was never evidenced. "
              + "If the only address you can quote is abroad, omit 'address' and record the fact in "
              + "limitations instead. The same holds for 'phone': give the number that rings in this "
              + "company's own country, not a global +1 or +44 support line.",
            items: {
              type: 'object',
              properties: {
                field: { type: 'string', enum: [...FIELDS] },
                value: quoted('The value, copied from the quote.'),
                observationId: quoted('The id of the observed page, e.g. obs_3.'),
                quote: quoted('Text copied exactly from that page, at least 8 characters.'),
              },
              required: ['field', 'value', 'observationId', 'quote'],
            },
          },
          risks: {
            type: 'array',
            description: 'Quoted concerns needing human review. Uncertainty is not fraud.',
            items: {
              type: 'object',
              properties: {
                kind: { type: 'string', enum: ['fee_request', 'credential_request', 'impersonation_warning'] },
                observationId: { type: 'string' },
                quote: { type: 'string' },
              },
              required: ['kind', 'observationId', 'quote'],
            },
          },
          limitations: {
            type: 'array',
            description: 'What you could not establish and why, including any page that blocked you.',
            items: { type: 'string' },
          },
        },
        required: ['facts', 'risks', 'limitations'],
      },
    },
  },
];
