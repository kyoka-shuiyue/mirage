import * as React from 'react'
import type { CodexOAuthBrowserPrompt } from '@proma/shared'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

interface CodexOAuthBrowserFallbackProps {
  prompt: CodexOAuthBrowserPrompt
}

/** 仅在当前浏览器登录等待回传时展示，不持久化回调地址或授权码。 */
export function CodexOAuthBrowserFallback({ prompt }: CodexOAuthBrowserFallbackProps): React.ReactElement {
  const [input, setInput] = React.useState('')
  const [submitting, setSubmitting] = React.useState(false)
  const [submitted, setSubmitted] = React.useState(false)
  const [error, setError] = React.useState('')
  const inputId = React.useId()
  const errorId = React.useId()

  const submit = async (): Promise<void> => {
    if (!input.trim() || submitting || submitted) return
    setSubmitting(true)
    setError('')
    try {
      const result = await window.electronAPI.codexOAuthSubmitCallback(prompt.requestId, input)
      if (result.success) {
        setInput('')
        setSubmitted(true)
      } else setError(result.message ?? '回调提交失败，请重试。')
    } catch {
      setError('回调提交失败，请重试。')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground space-y-2">
      <p>正在等待浏览器返回登录结果。如果已显示成功却仍在等待，可改用上方的设备码登录。</p>
      <a href={prompt.authorizationUrl} target="_blank" rel="noreferrer" className="text-primary hover:underline">重新打开本次授权页面</a>
      {submitted ? <p role="status">回调已提交，正在完成登录…</p> : (
        <>
          <label htmlFor={inputId} className="block">若浏览器已跳转到 localhost 但无法连接，粘贴地址栏中的完整回调地址：</label>
          <Input
            id={inputId}
            value={input}
            onChange={(event) => { setInput(event.target.value); setError('') }}
            placeholder="http://localhost:1455/auth/callback?…"
            autoComplete="off"
            spellCheck={false}
            disabled={submitting}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? errorId : undefined}
            className="h-8 text-xs"
            onKeyDown={(event) => {
              if (event.key === 'Enter') { event.preventDefault(); void submit() }
            }}
          />
          <Button variant="outline" size="sm" type="button" onClick={() => void submit()} disabled={!input.trim() || submitting} className="w-full">
            {submitting ? '提交中…' : '提交回调地址'}
          </Button>
          {error && <p id={errorId} role="alert" className="text-destructive break-words">{error}</p>}
        </>
      )}
    </div>
  )
}
