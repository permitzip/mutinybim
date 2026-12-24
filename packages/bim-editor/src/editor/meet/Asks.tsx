'use client'

import { Bot, Send, X } from 'lucide-react'
import { useEffect, useState, type RefObject } from 'react'
import { toast } from 'sonner'
import { ASK_CHARS, type AskPlace, type MeetingAsk } from '@permitzip/bim-sync/meetings'
import { Button } from '../../ui/button'
import { Input } from '../../ui/input'
import type { MeetRoom, RoomState } from './room'

/** The model as an assistant names it, branch included. */
export interface AssistantTarget {
  readonly projectId: string
  readonly modelId: string
}

/** An assistant that listens takes a request at once. Between two of its calls there can be a few seconds. */
const NOBODY_LISTENS_MS = 20_000

/** Each open request in the meeting on a line of its own. Its person can take theirs back. */
export function AskLines({ state, room, prompt }: { readonly state: RoomState; readonly room: MeetRoom; readonly prompt: () => string }) {
  if (state.asks.length === 0) return null
  return (
    <ul className="flex flex-col gap-1.5 border-t pt-2" aria-live="polite" data-testid="meet-asks">
      {state.asks.map((ask) => (
        <li key={ask.id} className="flex flex-col gap-1">
          {ask.from === state.you
            ? <OwnAsk key={ask.state} ask={ask} prompt={prompt} cancel={() => room.act({ kind: 'withdraw' })} />
            : <AskWords ask={ask} says={othersLine(state.people.find((p) => p.id === ask.from)?.name ?? 'Someone', ask)} />}
        </li>
      ))}
    </ul>
  )
}

function AskWords({ ask, says }: { readonly ask: MeetingAsk; readonly says: string }) {
  return (
    <span className="min-w-0 break-words">
      <Bot className="mr-1 inline size-3 text-muted-foreground" aria-hidden />{says}
      {ask.text && <span className="block text-muted-foreground">“{ask.text}”</span>}
    </span>
  )
}

function OwnAsk({ ask, prompt, cancel }: { readonly ask: MeetingAsk; readonly prompt: () => string; readonly cancel: () => void }) {
  const [alone, setAlone] = useState(false)
  useEffect(() => {
    if (ask.state !== 'waiting') return
    const timer = setTimeout(() => setAlone(true), NOBODY_LISTENS_MS)
    return () => clearTimeout(timer)
  }, [ask.state])
  return (
    <>
      <div className="flex items-start gap-1">
        <div className="min-w-0 flex-1"><AskWords ask={ask} says={alone ? "Your assistant isn't listening." : ownLine(ask)} /></div>
        <Button size="icon" variant="ghost" className="size-7 shrink-0" aria-label={ask.state === 'ready' || ask.state === 'stopped' ? 'Clear this request' : 'Take this request back'} onClick={cancel}><X /></Button>
      </div>
      {alone && (
        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={(e) => {
          e.currentTarget.blur()
          navigator.clipboard.writeText(prompt()).then(() => toast('Copied. Paste it into your assistant and it will start listening.'), () => toast.error("The message couldn't be copied."))
        }}>Copy a message that starts it</Button>
      )}
    </>
  )
}

function ownLine(ask: MeetingAsk): string {
  if (ask.state === 'waiting') return 'Waiting for your assistant…'
  if (ask.state === 'ready') return `Ready${ask.change ? `: ${ask.change}` : ''}. Approve it in your assistant.`
  if (ask.state === 'stopped') return 'Your assistant stopped without a change. See what it said, or ask again.'
  return 'Your assistant is working on it.'
}

function othersLine(name: string, ask: MeetingAsk): string {
  if (ask.state === 'waiting') return `${name} asked for a change.`
  if (ask.state === 'ready') return `${name} has a change to approve${ask.change ? `: ${ask.change}` : ''}.`
  if (ask.state === 'stopped') return `${name}'s assistant stopped without a change.`
  return `${name}'s assistant is working on a change.`
}

/** Where a person types what they want changed. It goes with the place they stood in when they opened it. */
export function AskBox({ room, place, input, onClose }: { readonly room: MeetRoom; readonly place: AskPlace | undefined; readonly input: RefObject<HTMLInputElement | null>; readonly onClose: () => void }) {
  const [text, setText] = useState('')
  return (
    <form className="flex flex-col gap-1 border-t pt-2" data-testid="meet-ask" onSubmit={(e) => {
      e.preventDefault()
      if (room.ask(text, place)) onClose()
    }}>
      <div className="flex gap-1">
        <Input ref={input} value={text} maxLength={ASK_CHARS} aria-label="Ask your assistant for a change" placeholder="Put a door here" className="h-7 text-xs"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return
            // Back to the walk, not out of it.
            e.preventDefault()
            e.stopPropagation()
            onClose()
          }} />
        <Button size="icon" type="submit" className="size-7 shrink-0" aria-label="Ask" disabled={text.trim() === ''}><Send /></Button>
      </div>
      <p className="text-muted-foreground">{place ? 'It also gets where you stand and what you look at. ' : ''}Everyone signed in here sees what you ask. Nothing changes until you approve it.</p>
    </form>
  )
}

/** What a person pastes into their assistant so it listens to them. */
export function listenPrompt({ projectId, modelId }: AssistantTarget): string {
  return [
    "I'm in a meeting in a MutinyBIM model. Listen for the changes I ask for there.",
    `Call bim_model_summary with project_id ${JSON.stringify(projectId)}, model_id ${JSON.stringify(modelId)} and wait_for_requests: true. When it gives you a request, write a script for it, preview it with bim_run_script and pass the request's id as request. Show me the preview, and apply it only after I approve.`,
    'Then make the same call again and keep listening until I tell you to stop.',
  ].join('\n')
}
