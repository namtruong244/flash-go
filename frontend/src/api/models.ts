import type { components, paths } from './generated'
export type Schemas = components['schemas']
type Full<T> = T extends object ? { [K in keyof T]-?: Full<T[K]> } : T
export type User = Full<Schemas['UserAccountResponse']>
export type Deck = Full<Schemas['DeckResponse']>
export type DeckDetail = Full<Schemas['DeckDetailResponse']>
export type Today = Omit<Full<Schemas['StudyTodayResponse']>, 'resumableSession' | 'primaryDeck'> & {
  resumableSession?: Pick<
    Session,
    'sessionId' | 'deckName' | 'currentIndex' | 'totalCards' | 'deckId' | 'reviewedCount'
  >
  primaryDeck?: Deck
}
export type Field = Required<Omit<Schemas['FieldDefinition'], 'usedOnLabel' | 'notesWithData'>> &
  Pick<Schemas['FieldDefinition'], 'usedOnLabel' | 'notesWithData'>
export type Block = {
  fieldId: string
  style?: 'plain' | 'quote' | 'callout' | 'badge'
  fontFamily?: string
  fontSizePx?: number
  backgroundToken?: string
}
export type Template = Omit<Schemas['CardTemplateInput'], 'frontBlocks' | 'backBlocks'> & {
  frontBlocks: Block[]
  backBlocks: Block[]
  optionalReverseFlagFieldId?: string
}
export type NoteType = Omit<Required<Schemas['NoteType']>, 'fields' | 'templates'> & {
  fields: Field[]
  templates: Template[]
}
export type Choice = { text: string; rationale: string }
export type Gap = {
  gapIndex: number
  answer: string
  hint: string
  choices: Choice[]
  shuffleChoices: boolean
  excludedAlternatives?: string[]
  start?: number
  end?: number
}
export type Pin = {
  labelIndex: number
  text: string
  anchorX: number
  anchorY: number
  badgeX: number
  badgeY: number
}
export type Glyph = { kanji: string; gloss: string; reading?: string }
export type Distractor = Glyph & { similarityType: string; targetIndex: number; pinned: boolean }
export type Kanji = {
  targetWord: string
  targetGlosses: Glyph[]
  distractors: Distractor[]
  shuffleTiles: boolean
}
export type Occlusion = { labels: Pin[]; imageMediaId: string; hideOtherLabels: boolean }
export type Media = Omit<Required<Schemas['MediaAsset']>, 'source'> &
  Pick<Schemas['MediaAsset'], 'source'>
export type Values = Record<string, unknown>
export type Note = {
  noteId: string
  deckId: string
  noteTypeId: string
  fields: Values
  tags: string[]
  clozeConfig?: { gaps: Gap[] }
  kanjiConfig?: Kanji
  occlusionConfig?: Occlusion
  cards?: { cardId: string }[]
  media?: Media[]
}
export type Notes = Full<Schemas['NoteListResponse']>
export type Rating = 'again' | 'hard' | 'good' | 'easy'
type RawSession = Full<Schemas['PreloadedSessionResponse']>
export type Card = Omit<
  RawSession['cards'][number],
  'fields' | 'template' | 'clozePayload' | 'kanjiPayload' | 'occlusionPayload'
> & {
  pendingPreview?: boolean
  fields: Values
  template: Template
  clozePayload?: Partial<Gap> & { gaps?: Gap[]; passage?: string }
  kanjiPayload?: Kanji
  occlusionPayload?: Occlusion & { labelIndex?: number; imageUrl?: string }
  media?: Media[]
  mediaById?: Record<string, string>
  fieldDefinitions?: Field[]
  primaryText?: string
  secondaryText?: string
}
export type Session = Omit<RawSession, 'cards'> & { cards: Card[] }
export type Review = Omit<Full<Schemas['ReviewSubmitResponse']>, 'requeueCard'> & { requeueCard?: Card }
export type Progress = Full<Schemas['ProgressSummaryResponse']>
export type ImportPreview = Full<Schemas['ImportPreviewResponse']>
export type Preset = {
  presetId: string
  name: string
  desiredRetention: number
  newCardsPerDay: number
  maxReviewsPerDay: number
  relearningSteps: string[]
  isDefault?: boolean
}
export type Request<P extends keyof paths, M extends keyof paths[P] = 'post'> = paths[P][M] extends {
  requestBody: { content: { 'application/json': infer T } }
}
  ? T
  : never
export type SessionOptions = Request<'/study/sessions'>
export type Download = { downloadUrl: string; filename: string; expiresAt: string }
