import type { Metadata } from 'next'
import { Poppins } from 'next/font/google'
import './globals.css'
import { Monitoring } from '@/components/shared/monitoring'
import { monitoringEnabled } from '@/lib/monitoring'

const poppins = Poppins({
  variable: '--font-poppins',
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
})

export const metadata: Metadata = {
  title: 'Rifas',
}

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="es-MX" className={`${poppins.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col font-sans">
        {children}
        {monitoringEnabled() && <Monitoring />}
      </body>
    </html>
  )
}
