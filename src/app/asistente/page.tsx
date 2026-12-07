'use client'

import { Suspense, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Tabs } from '@base-ui/react/tabs'
import { page, pageTitle } from '@/components/strategies/ui'
import { cn } from '@/lib/utils'
import ProfileTab from './ProfileTab'
import SettingsTab from './SettingsTab'
import UsageStats from './UsageStats'

// odd/tasks/ai-experience.md S8, S18: the page has three tabs; ?tab=perfil and ?tab=estadisticas deep-link the others.
type TabKey = 'configuracion' | 'perfil' | 'estadisticas'
const URLS: Record<TabKey, string> = { configuracion: '/asistente', perfil: '/asistente?tab=perfil', estadisticas: '/asistente?tab=estadisticas' }
const fromQuery = (tab: string | null): TabKey => (tab === 'perfil' || tab === 'estadisticas' ? tab : 'configuracion')
// Same look as OnsTabs, as real ARIA tabs (arrow keys move between them).
const tabClass = cn(
  'relative inline-flex min-h-11 flex-none items-center whitespace-nowrap px-3 text-sm font-medium text-ink-2 hover:text-ink',
  'focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
  'data-[active]:text-ink data-[active]:after:absolute data-[active]:after:inset-x-3 data-[active]:after:bottom-0 data-[active]:after:h-0.5 data-[active]:after:rounded-full data-[active]:after:bg-accent',
)

function AssistantTabs() {
  const router = useRouter()
  const fromUrl = fromQuery(useSearchParams().get('tab'))
  const [tab, setTab] = useState<TabKey>(fromUrl)
  // A link to /asistente while on the stats tab (or back) changes the URL under us: follow it.
  const [seenUrl, setSeenUrl] = useState(fromUrl)
  if (seenUrl !== fromUrl) { setSeenUrl(fromUrl); setTab(fromUrl) }

  const change = (next: TabKey) => {
    setTab(next)
    router.replace(URLS[next], { scroll: false }) // replace: switching tabs is not a navigation step
  }

  return (
    <Tabs.Root value={tab} onValueChange={v => change(v as TabKey)}>
      <Tabs.List aria-label="Secciones del asistente" className="mb-6 flex gap-1 overflow-x-auto border-b border-line">
        <Tabs.Tab value="configuracion" className={tabClass}>Configuración</Tabs.Tab>
        <Tabs.Tab value="perfil" className={tabClass}>Perfil</Tabs.Tab>
        <Tabs.Tab value="estadisticas" className={tabClass}>Estadísticas</Tabs.Tab>
      </Tabs.List>
      {/* keepMounted: the form keeps its unsaved edits while the user looks at the statistics. */}
      <Tabs.Panel value="configuracion" keepMounted><SettingsTab /></Tabs.Panel>
      {/* keepMounted too: the profile form keeps its unsaved edits; it reads the profile the first time the tab is shown. */}
      <Tabs.Panel value="perfil" keepMounted><ProfileTab active={tab === 'perfil'} /></Tabs.Panel>
      {/* Not kept: usage is fetched when the tab is shown. */}
      <Tabs.Panel value="estadisticas"><div className="max-w-[980px]"><UsageStats /></div></Tabs.Panel>
    </Tabs.Root>
  )
}

export default function AssistantSettingsPage() {
  return (
    <div className={page}>
      <h1 className={pageTitle}>Asistente IA</h1>
      <p className="mb-6 mt-2 max-w-[60ch] text-ink-2">
        Elegí el proveedor y el modelo, y pegá tu propia clave de API. El asistente vive en un panel lateral de toda la app: conoce tu cartera y puede armar alertas, que solo se crean cuando las confirmás.
      </p>
      <Suspense fallback={null}>
        <AssistantTabs />
      </Suspense>
    </div>
  )
}
