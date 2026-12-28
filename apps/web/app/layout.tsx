import '@fontsource-variable/archivo';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata = { title: process.env.NEXT_PUBLIC_APP_NAME || 'Hiring For Real' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
