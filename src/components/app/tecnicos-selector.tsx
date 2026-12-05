"use client"

import { Checkbox } from "@/components/ui/checkbox"

type Tecnico = { id: string; name: string }

export function TecnicosSelector({ opciones = [], asignados = [], value, onChange, disabled = false, label = "Técnicos asignados" }: {
  label?: string
  opciones?: Tecnico[]
  asignados?: Tecnico[]
  value: string[]
  onChange: (ids: string[]) => void
  disabled?: boolean
}) {
  // Conservar visibles los técnicos ya asignados aunque hayan sido desactivados.
  const tecnicos = [...new Map([...asignados, ...opciones].map((t) => [t.id, t])).values()]
    .sort((a, b) => a.name.localeCompare(b.name, "es"))

  return (
    <fieldset disabled={disabled} className="space-y-2">
      <legend className="mb-2 text-xs font-medium">{label}</legend>
      <div className="max-h-56 space-y-1 overflow-y-auto rounded-md border p-2">
        {tecnicos.map((t) => (
          <label key={t.id} className="flex cursor-pointer items-center gap-2 rounded p-2 text-sm hover:bg-muted">
            <Checkbox
              checked={value.includes(t.id)}
              disabled={disabled}
              onCheckedChange={(checked) => onChange(checked === true
                ? [...new Set([...value, t.id])]
                : value.filter((id) => id !== t.id))}
            />
            <span>{t.name}</span>
          </label>
        ))}
        {!tecnicos.length && <p className="p-2 text-xs text-muted-foreground">No hay técnicos disponibles.</p>}
      </div>
      <p className="text-xs text-muted-foreground">
        {value.length ? `${value.length} técnico(s) seleccionado(s).` : "Sin asignar."} Puedes seleccionar varios.
      </p>
    </fieldset>
  )
}
