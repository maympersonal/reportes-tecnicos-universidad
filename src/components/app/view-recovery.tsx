"use client"

import { Component, type ErrorInfo, type ReactNode } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { AlertCircle } from "lucide-react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"

export function LoadError({ onRetry, retrying = false }: { onRetry: () => void; retrying?: boolean }) {
  return (
    <Alert variant="destructive">
      <AlertCircle />
      <AlertTitle>No se pudieron cargar los datos</AlertTitle>
      <AlertDescription>
        <p>Comprueba la conexión y vuelve a intentarlo.</p>
        <Button variant="outline" size="sm" onClick={onRetry} disabled={retrying}>
          {retrying ? "Reintentando…" : "Reintentar"}
        </Button>
      </AlertDescription>
    </Alert>
  )
}

export function ViewRecovery({ name, children }: { name: string; children: ReactNode }) {
  const client = useQueryClient()
  return (
    <RenderBoundary name={name} onRetry={() => { void client.resetQueries({ queryKey: ["estadisticas"] }) }}>
      {children}
    </RenderBoundary>
  )
}

// Mantiene la navegación disponible si un gráfico o una animación falla al renderizar.
class RenderBoundary extends Component<{ name: string; children: ReactNode; onRetry: () => void }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`Error al mostrar ${this.props.name}`, error, info.componentStack)
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <Alert variant="destructive">
        <AlertCircle />
        <AlertTitle>No se pudo mostrar {this.props.name}</AlertTitle>
        <AlertDescription>
          <p>Puedes volver a abrir esta vista o continuar navegando.</p>
          <Button variant="outline" size="sm" onClick={() => {
            this.props.onRetry()
            this.setState({ failed: false })
          }}>
            Volver a intentar
          </Button>
        </AlertDescription>
      </Alert>
    )
  }
}
