/**
 * `/ask`: a shopper asks the shop. An AI answers from the shop's own products,
 * and what it shows can go into the cart from here. Without page script the
 * question is an ordinary search.
 */

import { useServerFn } from '@tanstack/react-start'
import type { AssistantReply } from '@weldsuite/commerce-sdk'
import { errorMessage, format, PlusIcon, Price, productPath, SendIcon, ShopLink, ThemeImage, useShop } from '@weldsuite/storefront-theme'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { MAX_CHARS, messagesFor, type Turn } from '@/lib/conversation'
import { askShop } from '@/lib/server/actions/ask'
import { addItem } from '@/lib/server/actions/cart'
import { FormMessage, ShopForm, SubmitButton } from './shop-form'
import { QueryError } from './template-view'

/** The conversation of this tab, so it is still there after a look at a product. Written in the browser only. */
let kept: Turn[] = []

function ProductAnswer({ product }: Readonly<{ product: AssistantReply['products'][number] }>) {
  const { shop } = useShop()
  const image = product.featuredImageUrl ?? product.images[0]?.url ?? null
  const values = { name: product.name }
  const round = 'shop-btn shop-btn-primary size-11 shrink-0 rounded-full p-0'
  let action = null
  if (!product.available) action = <span className="shop-hint shrink-0">{shop.strings.product.soldOut}</span>
  else if (product.variants.length > 0) {
    // A size or colour still has to be chosen, on the product's own page.
    action = (
      <ShopLink href={productPath(product)} className={round}>
        <PlusIcon />
        <span className="sr-only">{format(shop.strings.ask.choose, values)}</span>
      </ShopLink>
    )
  }
  return (
    <li className="flex flex-col gap-3 rounded-shop border border-shop-border p-3">
      <div className="flex items-center gap-3">
        <div className="size-16 shrink-0 overflow-hidden rounded-shop bg-shop-muted">
          {image ? <ThemeImage src={image} alt="" className="size-full object-cover" sizes="4rem" width={64} height={64} /> : null}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <ShopLink href={productPath(product)} className="font-medium leading-snug underline-offset-4 hover:underline">
            {product.name}
          </ShopLink>
          {product.reason ? <span className="shop-hint">{product.reason}</span> : null}
          <Price amount={product.price} compareAt={product.compareAtPrice} currency={product.currency} />
        </div>
        {action}
        {action ? null : (
          <ShopForm action={addItem} back="/ask" aria-label={product.name} className="contents">
            <input type="hidden" name="productId" value={product.id} />
            <input type="hidden" name="quantity" value="1" />
            <SubmitButton className={round}>
              <PlusIcon />
              <span className="sr-only">{format(shop.strings.ask.add, values)}</span>
            </SubmitButton>
            <FormMessage />
          </ShopForm>
        )}
      </div>
    </li>
  )
}

function Answer({ turn }: Readonly<{ turn: Turn }>) {
  const { shop } = useShop()
  const s = shop.strings.ask
  if (turn.problem) return <p className="shop-alert">{turn.problem}</p>
  if (!turn.answer) return <p className="shop-hint motion-safe:animate-pulse">{s.thinking}</p>
  const { reply, products } = turn.answer
  return (
    <div className="flex flex-col gap-4">
      {reply ? <p className="whitespace-pre-line">{reply}</p> : null}
      {!reply && products.length === 0 ? <p>{s.none}</p> : null}
      {products.length > 0 ? (
        // eslint-disable-next-line jsx-a11y/no-redundant-roles
        <ul role="list" className="flex flex-col gap-3">
          {products.map((product) => (
            <ProductAnswer key={product.id} product={product} />
          ))}
        </ul>
      ) : null}
    </div>
  )
}

export function AskPage() {
  const { shop } = useShop()
  const s = shop.strings.ask
  const ask = useServerFn(askShop)
  const id = useId()
  const [turns, setTurns] = useState<Turn[]>(() => kept)
  const [text, setText] = useState('')
  const latest = useRef<HTMLLIElement>(null)
  const busy = turns.some((turn) => !turn.answer && !turn.problem)

  // The newest question goes to the top of the screen, with its answer under it.
  const last = turns.at(-1)?.id
  useEffect(() => {
    if (last !== undefined) latest.current?.scrollIntoView({ block: 'start' })
  }, [last])

  const change = (next: Turn[]) => {
    kept = next
    setTurns(next)
  }

  const send = async (words: string) => {
    const question = words.trim().slice(0, MAX_CHARS)
    if (!question || busy) return
    const before = kept
    const turn: Turn = { id: (before.at(-1)?.id ?? 0) + 1, question, answer: null, problem: null }
    change([...before, turn])
    setText('')
    let done: Turn
    try {
      const result = await ask({ data: { messages: messagesFor(before, question) } })
      done = result.ok ? { ...turn, answer: result.answer } : { ...turn, problem: result.message }
    } catch {
      done = { ...turn, problem: errorMessage(shop.strings, 'NETWORK_ERROR') }
    }
    change(kept.map((known) => (known.id === turn.id ? done : known)))
  }

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    void send(text)
  }

  // The examples before the first question, then what the last answer suggests.
  const offered = turns.length === 0 ? Object.values(s.examples) : (turns.at(-1)?.answer?.suggestions ?? [])
  const suggestions = busy ? [] : offered
  return (
    <div className="shop-container flex min-h-[70dvh] max-w-2xl flex-col gap-6 pt-8">
      <QueryError />
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold">{s.title}</h1>
        {turns.length === 0 ? <p>{s.intro}</p> : null}
      </div>
      <ol role="log" aria-label={s.title} aria-busy={busy || undefined} className="flex flex-col gap-6">
        {turns.map((turn) => (
          <li key={turn.id} ref={turn.id === last ? latest : undefined} className="flex scroll-mt-24 flex-col gap-4">
            <p className="max-w-[85%] self-end rounded-2xl rounded-ee-sm bg-shop-primary px-4 py-3 text-shop-on-primary">
              <span className="sr-only">{`${s.you} `}</span>
              {turn.question}
            </p>
            <Answer turn={turn} />
          </li>
        ))}
      </ol>
      {suggestions.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {suggestions.map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              onClick={() => void send(suggestion)}
              className="min-h-11 cursor-pointer rounded-full border border-shop-border px-4 py-2 text-start text-sm hover:bg-shop-muted hover:text-shop-on-muted"
            >
              {suggestion}
            </button>
          ))}
        </div>
      ) : null}
      <div className="sticky bottom-0 mt-auto bg-shop-bg pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
        <form action="/search" method="get" onSubmit={onSubmit} className="flex items-center gap-2">
          <label htmlFor={id} className="sr-only">
            {s.label}
          </label>
          <input
            id={id}
            name="q"
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder={s.placeholder}
            maxLength={MAX_CHARS}
            autoComplete="off"
            enterKeyHint="send"
            aria-describedby={`${id}-note`}
            className="shop-input min-h-12 rounded-full px-5"
          />
          <button type="submit" aria-disabled={busy || undefined} className="shop-btn shop-btn-primary size-12 shrink-0 rounded-full p-0">
            <SendIcon />
            <span className="sr-only">{s.send}</span>
          </button>
        </form>
        <p id={`${id}-note`} className="shop-hint pt-2 text-center">
          {s.note}
        </p>
      </div>
    </div>
  )
}
