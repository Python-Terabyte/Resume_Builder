/**
 * Report Builder AI task definitions (BrandFox-specific; intentionally NOT part of the future
 * gateway). Prompt text and model choices are unchanged from the original route implementation.
 */
export const REPORT_AI_ACTIONS = ['rewrite', 'exec-summary', 'insights', 'toc'] as const
export type ReportAIAction = (typeof REPORT_AI_ACTIONS)[number]

export const REPORT_AI_TONES = ['professional', 'concise', 'formal', 'persuasive'] as const
export type ReportAITone = (typeof REPORT_AI_TONES)[number]

export const MAX_AI_CONTENT_CHARS = 8000

export function isReportAIAction(v: unknown): v is ReportAIAction {
  return typeof v === 'string' && (REPORT_AI_ACTIONS as readonly string[]).includes(v)
}

export function isReportAITone(v: unknown): v is ReportAITone {
  return typeof v === 'string' && (REPORT_AI_TONES as readonly string[]).includes(v)
}

export function buildReportPrompt(
  action: ReportAIAction,
  content: string,
  tone?: ReportAITone,
): { prompt: string; model: string } {
  switch (action) {
    case 'rewrite':
      return {
        model: 'claude-haiku-4-5-20251001',
        prompt: `Rewrite the following text in a ${tone ?? 'professional'} business tone. Improve clarity, flow, and impact while preserving the original meaning. Return only the rewritten text with no commentary:\n\n${content}`,
      }
    case 'exec-summary':
      return {
        model: 'claude-sonnet-4-6',
        prompt: `You are a professional business writer. Based on the following report content, write a concise executive summary in 2–3 paragraphs. Focus on key metrics, findings, and strategic implications. Use clear language suitable for senior stakeholders. Return only the executive summary text:\n\n${content}`,
      }
    case 'insights':
      return {
        model: 'claude-sonnet-4-6',
        prompt: `You are a business analyst. Analyze the following data and provide 3–5 key insights as clear, actionable bullet points. Each bullet should open with a specific observation followed by its business implication. Start each bullet with a • character. Return only the bullet points:\n\n${content}`,
      }
    case 'toc':
      return {
        model: 'claude-haiku-4-5-20251001',
        prompt: `Generate a professional Table of Contents based on the following document structure. Use a clean numbered format. Include the section hierarchy with sub-entries indented. Return only the formatted table of contents:\n\n${content}`,
      }
  }
}
