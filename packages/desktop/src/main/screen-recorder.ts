/**
 * Screen Recorder — records screen via macOS screencapture, sends to Gemini for understanding.
 *
 * Flow:
 *   Cmd+Shift+R → start recording → Cmd+Shift+R → stop → Gemini → text context document
 */
import { execFile, type ChildProcess } from 'child_process'
import { tmpdir } from 'os'
import { join } from 'path'
import { readFile, unlink, stat } from 'fs/promises'
import { ipcMain, Tray, BrowserWindow } from 'electron'

let recordingProcess: ChildProcess | null = null
let isRecording = false
let recordingPath = ''
let finalVideoPath = ''
let finalMimeType = 'video/webm'

const GEMINI_MODEL = process.env.KYWOO_GEMINI_MODEL || 'gemini-2.5-flash'
const GEMINI_PROMPT = `Please describe this screen recording in detail. Include:
1. What application(s) are visible
2. What the user appears to be doing
3. Key information shown on screen (text, code, data, UI elements)
4. Any notable actions or state changes

Output as structured text. Be specific and factual.`

export function getIsRecording(): boolean {
  return isRecording
}

export function startRecording(): string {
  if (isRecording) return recordingPath

  recordingPath = join(tmpdir(), `kywoo-recording-${Date.now()}.mov`)
  isRecording = true

  // macOS screencapture -v for video, -x for no sound
  recordingProcess = execFile('screencapture', ['-v', '-x', recordingPath], (err) => {
    if (err) {
      console.log('[recorder] Recording ended or cancelled:', err.message)
    }
    isRecording = false
    recordingProcess = null
  })

  console.log(`[recorder] Recording started: ${recordingPath}`)
  return recordingPath
}

export function stopRecording(): void {
  if (!isRecording || !recordingProcess) return

  // Send SIGINT to screencapture to stop gracefully
  recordingProcess.kill('SIGINT')
  console.log('[recorder] Recording stopped')
}

async function convertToWebm(movPath: string): Promise<{ path: string; mimeType: string }> {
  const webmPath = movPath.replace(/\.mov$/, '.webm')

  return new Promise((resolve) => {
    execFile('ffmpeg', [
      '-i', movPath,
      '-c:v', 'libvpx-vp9',
      '-crf', '30',        // quality (lower = better, 30 is good for screen content)
      '-b:v', '0',         // let CRF control quality
      '-an',               // no audio
      '-y',                // overwrite
      webmPath,
    ], async (err) => {
      if (err) {
        console.log(`[recorder] ffmpeg conversion failed, using mov: ${err.message}`)
        resolve({ path: movPath, mimeType: 'video/quicktime' })
        return
      }

      // Clean up original mov
      await unlink(movPath).catch(() => {})
      console.log('[recorder] Converted to webm')
      resolve({ path: webmPath, mimeType: 'video/webm' })
    })
  })
}

export async function processRecording(serverBaseUrl: string): Promise<{ title: string; description: string } | null> {
  if (!recordingPath) return null

  try {
    const fileStat = await stat(recordingPath)
    if (fileStat.size === 0) {
      console.log('[recorder] Recording file is empty, skipping')
      return null
    }

    // Convert mov → webm (falls back to mov if ffmpeg unavailable)
    const converted = await convertToWebm(recordingPath)
    finalVideoPath = converted.path
    finalMimeType = converted.mimeType

    const apiKey = process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY
    if (!apiKey) {
      console.error('[recorder] No GOOGLE_API_KEY or GEMINI_API_KEY set')
      return {
        title: `Screen Recording — ${new Date().toLocaleString()}`,
        description: `Screen recording captured at ${new Date().toISOString()}.\n\nVideo file: ${finalVideoPath}\n\n_Gemini API key not configured. Set GOOGLE_API_KEY to enable automatic visual understanding._`,
      }
    }

    const videoStat = await stat(finalVideoPath)
    console.log(`[recorder] Processing recording (${(videoStat.size / 1024 / 1024).toFixed(1)}MB, ${finalMimeType})...`)

    const videoBuffer = await readFile(finalVideoPath)
    const base64Video = videoBuffer.toString('base64')

    // Call Gemini API
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${apiKey}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{
          parts: [
            {
              inline_data: {
                mime_type: finalMimeType,
                data: base64Video,
              },
            },
            { text: GEMINI_PROMPT },
          ],
        }],
        generationConfig: {
          maxOutputTokens: 4096,
        },
      }),
    })

    if (!response.ok) {
      const errorText = await response.text()
      console.error(`[recorder] Gemini API error ${response.status}:`, errorText)
      return {
        title: `Screen Recording — ${new Date().toLocaleString()}`,
        description: `Screen recording captured. Gemini processing failed (${response.status}).`,
      }
    }

    const result = await response.json() as {
      candidates?: Array<{ content: { parts: Array<{ text?: string }> } }>
    }

    const text = result.candidates?.[0]?.content?.parts
      ?.filter(p => p.text)
      ?.map(p => p.text)
      ?.join('\n') || 'No description generated'

    // Clean up video file
    await unlink(finalVideoPath).catch(() => {})

    const titleMatch = text.match(/(?:^|\n)(?:#+\s*)?(.{10,60})/)
    const title = titleMatch
      ? `Screen: ${titleMatch[1].replace(/^#+\s*/, '').trim()}`
      : `Screen Recording — ${new Date().toLocaleString()}`

    return { title, description: text }
  } catch (err) {
    console.error('[recorder] Processing error:', err)
    return null
  }
}

export async function saveRecordingAsDocument(serverBaseUrl: string, title: string, description: string): Promise<void> {
  try {
    const markdown = `# ${title}\n\n_Captured: ${new Date().toISOString()}_\n\n${description}`

    const response = await fetch(`${serverBaseUrl}/api/files`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title,
        content: markdown,
        sourceType: 'screen_capture',
        spaceId: 'space_notes',
      }),
    })

    if (!response.ok) {
      console.error('[recorder] Failed to save document:', await response.text())
    } else {
      console.log(`[recorder] Document saved: ${title}`)
    }
  } catch (err) {
    console.error('[recorder] Save error:', err)
  }
}

export function setupRecorderIPC(getServerUrl: () => string): void {
  ipcMain.handle('recorder:is-recording', () => isRecording)

  ipcMain.handle('recorder:toggle', async () => {
    if (isRecording) {
      stopRecording()
      // Wait a moment for file to finalize
      await new Promise(r => setTimeout(r, 500))
      const result = await processRecording(getServerUrl())
      if (result) {
        await saveRecordingAsDocument(getServerUrl(), result.title, result.description)
      }
      return { status: 'stopped', result }
    } else {
      startRecording()
      return { status: 'recording' }
    }
  })
}
