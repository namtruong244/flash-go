import type { CSSProperties, InputHTMLAttributes } from 'react'
import { FileUp, Image, Upload, Volume2 } from 'lucide-react'

type RangeProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'min' | 'max'> & {
  value: number
  min?: number
  max?: number
}

// Let the browser own focus, keyboard stepping and pointer capture. Only the
// rail colour needs the position, taking the handle's travel into account.
export function Range({ min = 0, max = 100, value, style, ...props }: RangeProps) {
  const progress = max > min ? Math.max(0, Math.min(1, (value - min) / (max - min))) : 0
  return (
    <input
      {...props}
      type="range"
      min={min}
      max={max}
      value={value}
      style={{ ...style, '--progress': progress } as CSSProperties}
    />
  )
}

const fileIcons = { image: Image, audio: Volume2, upload: Upload, import: FileUp }

type FileProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'multiple'> & {
  kind?: keyof typeof fileIcons
  action: string
  filename?: string
  fileDetails?: string
}

// The native input covers the entire target; no scripted click, focus proxy or
// duplicate file state. The outer Label (or aria-label) names the actual input.
export function FilePicker({ kind = 'upload', action, filename, fileDetails, ...input }: FileProps) {
  const Icon = fileIcons[kind]
  return (
    <span className={'file-picker' + (kind === 'import' ? ' file-drop' : '')}>
      <input {...input} type="file" />
      <Icon aria-hidden="true" size={kind === 'import' ? 30 : 18} />
      <span aria-hidden="true">
        {filename && <strong>{filename}</strong>}
        {filename && fileDetails && <span>{fileDetails} · </span>}
        {filename ? 'Replace file' : action}
      </span>
    </span>
  )
}
