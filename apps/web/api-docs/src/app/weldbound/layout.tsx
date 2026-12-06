import { type Metadata } from 'next'

export const metadata: Metadata = {
  title: 'WeldBound',
  description:
    'Overview of WeldBound on the external API: email marketing to people who opted in, the scopes, and the topics endpoint.',
}

export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children
}
