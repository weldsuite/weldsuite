export function Video({
  src,
  poster,
  title,
  caption,
}: Readonly<{
  src: string
  poster?: string
  title: string
  caption?: string
}>) {
  return (
    <figure className="media">
      <video
        controls
        playsInline
        preload="metadata"
        poster={poster}
        aria-label={title}
        className="block h-auto w-full overflow-hidden rounded-xl border border-subtle-stroke bg-secondary-background"
      >
        <source src={src} type={src.endsWith('.webm') ? 'video/webm' : 'video/mp4'} />
      </video>
      {caption ? (
        <figcaption className="mt-3 text-center text-sm text-accent-foreground">{caption}</figcaption>
      ) : null}
    </figure>
  )
}
