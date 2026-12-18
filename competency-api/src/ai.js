'use strict';
/* Claude-powered assistance. Off unless ANTHROPIC_API_KEY is set; every feature has a non-AI fallback.
 * The AI never sets a rating, a score or a decision: it drafts and explains, people decide. */
const KEY = process.env.ANTHROPIC_API_KEY;
const MODEL = process.env.AI_MODEL || 'claude-sonnet-5-5';
const enabled = () => !!KEY;

async function ask(system, user, maxTokens = 900) {
  if (!KEY) throw Object.assign(new Error('AI is not configured'), { status: 503 });
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: MODEL, max_tokens: maxTokens, system, messages: [{ role: 'user', content: user }] }),
    signal: AbortSignal.timeout(45000),
  });
  if (!r.ok) throw Object.assign(new Error('AI request failed (' + r.status + ')'), { status: 502 });
  const j = await r.json();
  return (j.content || []).map(c => c.text || '').join('').trim();
}
const json = async (system, user, max) => { const t = await ask(system + '\nReply with JSON only, no prose, no code fences.', user, max); return JSON.parse(t.replace(/^```(json)?|```$/g, '').trim()); };

/* Evidence coach: helps a rater turn a vague comment into specific behavioural evidence, and flags bias. */
function coach({ competency, levels, rating, comment, role }) {
  return json(
    `You help raters in a government legal department write fair, behavioural evidence for a competency rating.
Never change or suggest a rating. Never invent events: only restructure what the rater wrote, and ask for what is missing.
Flag language that suggests bias (personality labels, age, gender, nationality, family, appearance, "always/never" generalisations, recency).`,
    `Competency: ${competency}\nLevel descriptors: ${JSON.stringify(levels)}\nRater role: ${role}\nRating given: ${rating ?? 'not yet chosen'}\nRater's comment: """${comment}"""
Return {"improved": "the comment rewritten as specific observed behaviour using only facts in the comment, or empty if too thin", "missing": ["up to 3 short questions asking for the situation, action or result that is missing"], "bias": ["any phrase that looks biased, with why, max 3"], "fit": "one sentence on whether the evidence matches the descriptors of the rating given"}`, 700);
}

/* Synthesis of all comments about one employee into themes, without attributing to individual raters. */
function synthesise({ name, title, rows }) {
  return json(
    `You summarise 360-degree competency feedback for a government legal department. Write in plain, constructive British English.
Never attribute a comment to a rater or rater type. Never quote more than six words of any comment. Do not speculate beyond the comments and scores.`,
    `Employee: ${name}, ${title}.\nPer competency (required level, assessed level, comments):\n${JSON.stringify(rows)}
Return {"strengths": ["max 3, each one sentence"], "development": ["max 3, each one sentence, specific"], "conversation": ["3 questions the manager could ask in the development conversation"]}`, 900);
}

/* HR's natural-language questions about capability, answered only from the aggregate data supplied. */
function analyst({ question, data }) {
  return ask(
    `You are a workforce capability analyst for the Legal Affairs Department in Dubai. Answer HR's question using ONLY the data supplied.
Be specific: name sections, competencies and numbers. If the data cannot answer it, say what is missing. Keep to 200 words. No preamble.
Ratings run 0.5-3; attainment is capped at the required level; "unassessed" never means zero.`,
    `Data: ${JSON.stringify(data)}\n\nQuestion: ${question}`, 900);
}

module.exports = { enabled, coach, synthesise, analyst, MODEL };
