import type { Metadata } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import './globals.css';

const geistSans = Geist({
  subsets: ['latin'],
  variable: '--font-geist-sans',
  display: 'swap',
});

const geistMono = Geist_Mono({
  subsets: ['latin'],
  variable: '--font-geist-mono',
  display: 'swap',
});

const SITE_URL = 'https://shirt-roster.vercel.app';
const TITLE = 'Shirt Roster';
const DESCRIPTION = 'Add shirt name, unique jersey number, and size.';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: TITLE,
  description: DESCRIPTION,
  alternates: {
    canonical: '/',
  },
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: 'any' },
      { url: '/favicon.png', type: 'image/png', sizes: '512x512' },
      { url: '/favicon.jpg', type: 'image/jpeg', sizes: '1200x1200' },
    ],
    shortcut: '/favicon.ico',
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  openGraph: {
    type: 'website',
    url: SITE_URL,
    siteName: 'Shirt Roster',
    title: TITLE,
    description: DESCRIPTION,
    locale: 'en_US',
    images: [
      {
        url: `${SITE_URL}/favicon.jpg`,
        secureUrl: `${SITE_URL}/favicon.jpg`,
        width: 1200,
        height: 1200,
        type: 'image/jpeg',
        alt: 'Shirt Roster Emblem',
      },
    ],
  },
  twitter: {
    card: 'summary',
    title: TITLE,
    description: DESCRIPTION,
    images: [`${SITE_URL}/favicon.jpg`],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} dark`}>
      <body className="min-h-screen bg-[#050811] font-sans text-[#eef4ff] antialiased selection:bg-sky-400/25 selection:text-sky-100">
        {children}
      </body>
    </html>
  );
}
