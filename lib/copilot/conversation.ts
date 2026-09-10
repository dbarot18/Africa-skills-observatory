/** Handle standalone social messages without retrieving data or calling a model. */
export function conversationalReply(question: string): string | null {
  const text = question.trim().toLowerCase().replace(/[.!?,]+$/u, "").trim();
  if (/^(hi|hello|hey|hiya|howdy)( there)?$|^good (morning|afternoon|evening)$/.test(text)) {
    return "Hi! What would you like to know about jobs or skills in Africa?";
  }
  if (/^(thanks|thank you|thanks a lot|thank you very much|cheers)$/.test(text)) {
    return "You're welcome! Let me know if you'd like to explore anything else.";
  }
  return null;
}
