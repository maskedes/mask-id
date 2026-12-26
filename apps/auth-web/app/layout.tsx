import type { Metadata } from 'next';
import Splash from '@/components/Splash';
import Topbar from '@/components/Topbar';
import { PreferencesProvider } from '@/lib/preferences';
import './globals.css';

export const metadata: Metadata = {
  title: 'M-ID',
  description: 'One account for all your applications',
  icons: {
    icon: '/favicon.ico',
    shortcut: '/favicon.ico',
    apple: '/m-id-logo.png',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body suppressHydrationWarning>
        <PreferencesProvider>
          <Topbar />
          <main className="shell wide">{children}</main>
          <Splash />
        </PreferencesProvider>
      </body>
    </html>
  );
}
