import type { ReactNode } from 'react';

export const metadata = { title: 'diopter packed fixture (Next)' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body style={{ margin: 0 }}>{children}</body>
    </html>
  );
}
