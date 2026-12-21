/**
 * Persona Analysis — reads user's context captures and uses LLM to propose
 * onboarding profile (role, goals, work style) and MBTI type with evidence.
 */

import type { Request, Response } from 'express'
import { getRecentContext } from '../context/capture.js'

interface OnboardingAnalysis {
  /** Proposed user role/identity */
  role: string
  /** Current goals/focus */
  goals: string[]
  /** Observed work patterns */
  workStyle: string[]
  /** MBTI dimension analysis with evidence */
  mbti: {
    type: string  // e.g. "INTJ"
    dimensions: {
      ei: { lean: 'E' | 'I'; reason: string }
      sn: { lean: 'S' | 'N'; reason: string }
      tf: { lean: 'T' | 'F'; reason: string }
      jp: { lean: 'J' | 'P'; reason: string }
    }
    summary: string
  }
  /** Suggested soul preset ID */
  suggestedPresetId: string
  /** Confidence: how much context was available */
  contextRichness: 'rich' | 'moderate' | 'sparse'
}

const ANALYSIS_PROMPT = `You are analyzing a user's AI conversation history to build an initial profile.

Based on the context below, extract:

1. **role**: What this person does (job title or role, 1 short sentence)
2. **goals**: 2-3 current goals or focus areas (short phrases)
3. **workStyle**: 2-3 observed work patterns (how they approach problems)
4. **mbti**: Analyze each MBTI dimension based on their behavior:
   - E/I (Extraversion vs Introversion): Do they think out loud with others or process internally?
   - S/N (Sensing vs Intuition): Do they focus on concrete details or abstract patterns?
   - T/F (Thinking vs Feeling): Do they prioritize logic/systems or people/values in decisions?
   - J/P (Judging vs Perceiving): Do they plan systematically or explore flexibly?
   For each dimension, give the lean (E/I/S/N/T/F/J/P) and a 1-sentence reason citing specific evidence.
   Then give the 4-letter type and a 1-sentence summary.
5. **suggestedPresetId**: Based on the MBTI type, map to one of these preset IDs:
   INTJ→strategist, INTP→sage, ENTJ→commander, ENTP→challenger,
   INFJ→mirror, INFP→poet, ENFJ→coach, ENFP→spark,
   ISTJ→anchor, ISFJ→guardian, ESTJ→pillar, ESFJ→connector,
   ISTP→mechanic, ISFP→artisan, ESTP→catalyst, ESFP→sunbeam

Output ONLY valid JSON matching this structure (no markdown, no explanation):
{
  "role": "...",
  "goals": ["...", "..."],
  "workStyle": ["...", "..."],
  "mbti": {
    "type": "XXXX",
    "dimensions": {
      "ei": { "lean": "X", "reason": "..." },
      "sn": { "lean": "X", "reason": "..." },
      "tf": { "lean": "X", "reason": "..." },
      "jp": { "lean": "X", "reason": "..." }
    },
    "summary": "..."
  },
  "suggestedPresetId": "..."
}

Write reasons in the same language the user uses (Chinese if they speak Chinese, English if English).`

export async function handleAnalyzeOnboarding(_req: Request, res: Response): Promise<void> {
  const context = getRecentContext(7) // wider window for onboarding

  if (!context || context.trim().length < 100) {
    // Not enough context — return a "sparse" result with defaults
    res.json({
      role: '',
      goals: [],
      workStyle: [],
      mbti: null,
      suggestedPresetId: 'mirror',
      contextRichness: 'sparse',
    })
    return
  }

  const contextRichness = context.length > 3000 ? 'rich' : 'moderate'

  try {
    const { internalLLMCall } = await import('../llm/sdk-client.js')

    const result = await internalLLMCall({
      prompt: `Here is the user's recent AI conversation context:\n\n${context.slice(0, 8000)}\n\nAnalyze this person and output the JSON profile.`,
      systemPrompt: ANALYSIS_PROMPT,
      model: 'claude-haiku-4-5-20251001',
    })

    const cleaned = result.replace(/```json?\s*/g, '').replace(/```\s*/g, '').trim()
    const analysis = JSON.parse(cleaned) as OnboardingAnalysis

    res.json({ ...analysis, contextRichness })
  } catch (err) {
    console.error('[persona-analyze] LLM analysis failed:', err)
    // Fallback
    res.json({
      role: '',
      goals: [],
      workStyle: [],
      mbti: null,
      suggestedPresetId: 'mirror',
      contextRichness: 'sparse',
    })
  }
}
