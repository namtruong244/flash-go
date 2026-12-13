import {useState} from 'react'
import {Pin,Sparkles} from 'lucide-react'
import {api} from '../../api/client'
import type {Kanji} from '../../api/models'
import {Btn,Label,Modal,Problem,useAction,useToast} from '../../design-system'
export function KanjiSuggestions({initial,reading,meaning,close,save}:{initial:Kanji;reading:string;meaning:string;close:()=>void;save:(k:Kanji)=>void}){
 const [current,set]=useState(initial),[count,quantity]=useState(Math.max(1,8-Array.from(initial.targetWord).length)),[similarity,choose]=useState('mixed'),a=useAction(),toast=useToast()
 function generate(){void a.run(async()=>{
 const data=await api<{targets:Kanji['targetGlosses'];suggestions:Kanji['distractors']}>('/ai/kanji-distractors','POST',{word:current.targetWord,reading,meaning,count,similarity,pinnedKanji:current.distractors.filter(d=>d.pinned).map(d=>d.kanji)})
 set({...current,targetGlosses:data.targets,distractors:data.suggestions})
 })}
 return <Modal title="AI distractors" onClose={close}>
 <h2>{current.targetWord} · {meaning}</h2>
 <div className="row"><Label label="Similarity"><select value={similarity} onChange={e=>choose(e.target.value)}>{['mixed','shape','meaning','radical'].map(k=><option key={k}>{k}</option>)}</select></Label>
 <Label label="Distractors"><input type="number" min={1} max={11} value={count} onChange={e=>quantity(+e.target.value)}/></Label></div>
 <Btn tone="plain" icon={Sparkles} onClick={generate} disabled={a.busy}>{current.distractors.length?'Regenerate':'Generate suggestions'}</Btn>
 {current.distractors.map((d,i)=><div className="row line" key={i}><h3>{current.targetGlosses?.[d.targetIndex]?.kanji||Array.from(current.targetWord)[d.targetIndex]} → {d.kanji}</h3><div className="grow">{d.gloss}<small>{d.similarityType}</small></div>
 <button type="button" aria-pressed={d.pinned} aria-label={'Pin '+d.kanji} onClick={()=>set({...current,distractors:current.distractors.map(v=>v===d?{...v,pinned:!v.pinned}:v)})}><Pin fill={d.pinned?'currentColor':'none'}/></button></div>)}
 <div className="row wrap tray">{[...Array.from(current.targetWord),...current.distractors.map(d=>d.kanji)].map((c,i)=><b key={i}>{c}</b>)}</div>
 <Problem error={a.error}/><Btn disabled={!current.distractors.length||a.busy} onClick={()=>{save(current);close();toast('Distractors applied.',()=>save(initial))}}>Apply distractors</Btn></Modal>
}
