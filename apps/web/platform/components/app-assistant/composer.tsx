/**
 * The fields people type in under the assistant's screens. `AskAgentComposer`
 * sends to WeldAgent, as on Home; `AssistantComposer` hands the words to the
 * screen itself (the questions about an app's figures).
 */
import { useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { AgentChatInput } from '@/components/weldagent/agent-chat-input';
import { isFeatureAvailable, isModuleOffered } from '@/lib/edition';

export function AssistantComposer({
  placeholder,
  isSending,
  onSubmit,
}: Readonly<{ placeholder?: string; isSending?: boolean; onSubmit: (text: string) => void }>) {
  const [input, setInput] = useState('');
  return (
    <AgentChatInput
      value={input}
      onChange={setInput}
      placeholder={placeholder}
      isSending={isSending}
      recordTags={false}
      variant="stacked"
      onSubmit={(text) => {
        if (!text.trim()) return;
        onSubmit(text.trim());
        setInput('');
      }}
    />
  );
}

/** Nothing where the deployment has no agent or no AI. */
export function AskAgentComposer({ placeholder }: Readonly<{ placeholder?: string }>) {
  const navigate = useNavigate();
  const [input, setInput] = useState('');
  if (!isModuleOffered('agent') || !isFeatureAvailable('assistant-ai')) return null;
  const ask = (text: string) => {
    const prompt = text.trim();
    if (prompt) void navigate({ to: '/new-chat', search: { prompt, conversation: undefined }, viewTransition: true });
  };
  return (
    <div className="shrink-0 px-6 pb-[13px]">
      <div className="weldagent-composer-vt mx-auto w-full max-w-3xl">
        <AgentChatInput value={input} onChange={setInput} onSubmit={ask} placeholder={placeholder} variant="stacked" />
      </div>
    </div>
  );
}
