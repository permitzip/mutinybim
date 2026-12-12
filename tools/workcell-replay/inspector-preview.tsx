import { useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { installFirstPartyAddOns } from '@permitzip/bim-first-party'
import { savedSliderStatus, type ModelState } from '@permitzip/bim-kernel'
import { withModelStatePacks } from '@permitzip/bim-kernel/packs'
import { checkResolvedSliderTravel } from '@permitzip/bim-lint'
import { SavedSliderCard, SavedSliderProof } from '../../packages/bim-editor/src/editor/inspector/SavedSliderCard'

interface Snapshot { readonly label: string; readonly model: ModelState }

const payload = document.getElementById('saved-fixture')
const mount = document.getElementById('root')
if (!payload?.textContent || !mount) throw Error('The saved synthetic fixtures are missing.')
const states = JSON.parse(payload.textContent) as Snapshot[]
installFirstPartyAddOns()

function Demo() {
  const [active,setActive] = useState(0)
  const snapshot = states[active]!
  const model = snapshot.model
  const part = model.elements.shuttle
  const native = useMemo(() => withModelStatePacks(model,()=>{
    const status = savedSliderStatus(model,'shuttle')
    return status.state === 'aligned' ? checkResolvedSliderTravel(model,status.resolution,[]) : null
  }), [model])
  if(part?.kind !== 'part') throw Error('The synthetic shuttle is missing.')
  return <main>
    <p className="overline">SYNTHETIC WORKCELL · SAVED REVISIONS</p>
    <h1>A move that survives reopening</h1>
    <p>Switch between accepted model snapshots. The stock card checks when you ask it to; nothing in this file writes a model.</p>
    <nav aria-label="Saved model snapshots">
      {states.map((s,i) => <button type="button" key={s.label} aria-pressed={active===i} onClick={()=>setActive(i)}>
        {s.label} · r{s.model.revision}
      </button>)}
    </nav>
    <div className="panels">
      <div>
        <h2>Editor card</h2>
        <SavedSliderCard model={model} part={part} />
      </div>
      <aside>
        <h2>Native-only fixture control</h2>
        <p>This separate control knows there are no linked models in these generated snapshots. The editor card is not given that assumption.</p>
        {native ? <SavedSliderProof answer={native} name={id=>id} /> : <p>No path was checked in this revision.</p>}
      </aside>
    </div>
    <footer>Offline fixture replay, not the hosted editor or a machine operation.</footer>
  </main>
}

createRoot(mount).render(<Demo />)
