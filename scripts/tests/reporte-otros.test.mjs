import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import test from "node:test"
import { SourceTextModule, SyntheticModule } from "node:vm"
import ts from "typescript"
import * as jsx from "react/jsx-runtime"

const source = await readFile(new URL("../../src/components/app/views/reporte-form-view.tsx", import.meta.url), "utf8")
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
}).outputText
const mock = (exports) => new SyntheticModule(Object.keys(exports), function () {
  for (const [key, value] of Object.entries(exports)) this.setExport(key, value)
})
function nodes(element) {
  if (Array.isArray(element)) return element.flatMap(nodes)
  if (!element || typeof element !== "object") return []
  return [element, ...nodes(element.props?.children)]
}

async function setup({ role = "tecnico", edit = false } = {}) {
  const writes = []
  const catalogWrites = []
  const errors = []
  const state = []
  let cursor = 0
  let changed = false
  const existing = { id: "report", tipoTarea: { id: "otros", codigo: "otros", nombre: "Otros" },
    area: { id: "area" }, descripcion: "Configuración de videoconferencia en el salón de reuniones.",
    usuarioNombre: "Ana", usuarioCorreo: "ana@example.invalid", tecnicosAsignadosIds: ["me"], equipos: [] }
  const mutation = (operation) => ({ isPending: false, mutate: (body) => writes.push({ operation, body }) })
  const forbidCatalog = async (...args) => { catalogWrites.push(args); throw new Error("Sin permiso para modificar catálogos") }
  const modules = {
    react: mock({ useState: (initial) => {
      const index = cursor++
      if (!(index in state)) state[index] = typeof initial === "function" ? initial() : initial
      return [state[index], (value) => {
        state[index] = typeof value === "function" ? value(state[index]) : value
        changed = true
      }]
    } }),
    "react/jsx-runtime": mock(jsx),
    "@/lib/store": mock({ useAppStore: (select) => select({
      user: { id: "me", role, permisos: ["reportes.crear", "reportes.editar"] },
      view: edit ? "reporte-editar" : "reporte-nuevo", selectedReporteId: edit ? "report" : null, setView() {},
    }) }),
    "@/lib/hooks": mock({
      useReporte: () => ({ data: edit ? { item: existing } : undefined, isLoading: false }),
      useCrearReporte: () => mutation("create"), useActualizarReporte: () => mutation("update"),
      useTiposTarea: () => ({ data: { items: [existing.tipoTarea, { id: "red", codigo: "red", nombre: "Configuración de red" }] } }),
      useTiposEquipo: () => ({ data: { items: [] } }), useCrearTipoEquipo: () => ({ mutateAsync: forbidCatalog }),
      useAreas: () => ({ data: { items: [{ id: "area", nombre: "Área" }] } }),
      useTecnicos: () => ({ data: { items: [] } }),
    }),
    "@/lib/api": mock({ apiFetch: forbidCatalog }),
    "@tanstack/react-query": mock({ useMutation: () => ({ mutateAsync: forbidCatalog }), useQueryClient: () => ({ invalidateQueries() {} }) }),
    "@/lib/constants": mock({ PRIORIDADES: [{ value: "media", label: "Media" }] }),
    sonner: mock({ toast: { error: (message) => errors.push(message), success() {}, info() {} } }),
  }
  // Mantiene los eventos del formulario real; sustituye únicamente componentes visuales.
  const ast = ts.createSourceFile("form.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  for (const statement of ast.statements) {
    if (!ts.isImportDeclaration(statement)) continue
    const name = statement.moduleSpecifier.text
    if (name.startsWith("@/components/") || name === "lucide-react") {
      modules[name] = mock(Object.fromEntries(statement.importClause.namedBindings.elements.map((element) => [element.name.text, element.name.text])))
    }
  }
  const module = new SourceTextModule(compiled)
  await module.link((name) => { assert.ok(modules[name], name); return modules[name] })
  await module.evaluate()
  function render() {
    let tree
    let attempts = 0
    do {
      cursor = 0
      changed = false
      tree = module.namespace.ReporteFormView()
      assert.ok(++attempts < 10, "El formulario no estabiliza su estado")
    } while (changed)
    return tree
  }
  const input = (id, value) => nodes(render()).find((n) => n.props?.id === id).props.onChange({ target: { value } })
  const select = (id, value) => nodes(render()).find((n) => n.type === "Select" && nodes(n).some((child) => child.props?.id === id)).props.onValueChange(value)
  const submit = () => nodes(render()).find((n) => n.type === "form").props.onSubmit({ preventDefault() {} })
  function fill(description) {
    select("tipoTarea", "otros")
    select("area", "area")
    input("usuarioNombre", "Ana")
    input("usuarioCorreo", "ana@example.invalid")
    input("descripcion", description)
  }
  return { writes, catalogWrites, errors, render, input, select, submit, fill, existing }
}

for (const role of ["tecnico", "auditor", "admin"]) {
  test(`${role}: guarda Otros usando solo la descripción y sin escribir en catálogos`, async () => {
    const app = await setup({ role })
    app.fill("Configuración de videoconferencia en el salón de reuniones.")
    await app.submit()
    assert.equal(app.writes.length, 1)
    assert.equal(app.writes[0].operation, "create")
    assert.equal(app.writes[0].body.tipoTareaId, "otros")
    assert.equal(app.writes[0].body.descripcion, app.existing.descripcion)
    assert.deepEqual(app.catalogWrites, [])
    assert.deepEqual(app.errors, [])
    assert.equal(nodes(app.render()).some((n) => n.props?.id === "nuevoTipoTarea"), false)
  })
}

test("Editar un reporte Otros conserva el tipo y la descripción sin exigir un nombre adicional", async () => {
  const app = await setup({ edit: true })
  await app.submit()
  assert.equal(app.writes[0].operation, "update")
  assert.equal(app.writes[0].body.tipoTareaId, "otros")
  assert.equal(app.writes[0].body.descripcion, app.existing.descripcion)
  app.input("descripcion", "Videoconferencia configurada y probada.")
  await app.submit()
  assert.equal(app.writes[1].body.descripcion, "Videoconferencia configurada y probada.")
  assert.deepEqual(app.catalogWrites, [])
})

test("Una descripción que coincide con otra categoría no cambia el tipo seleccionado", async () => {
  const app = await setup()
  app.fill("Configuración de red")
  await app.submit()
  assert.equal(app.writes[0].body.tipoTareaId, "otros")
  assert.deepEqual(app.catalogWrites, [])
  app.select("tipoTarea", "red")
  await app.submit()
  assert.equal(app.writes[1].body.tipoTareaId, "red")
  assert.equal(app.writes[1].body.descripcion, "Configuración de red")
})

test("Otros sigue exigiendo una descripción no vacía", async () => {
  const app = await setup()
  app.fill("   ")
  await app.submit()
  assert.deepEqual(app.writes, [])
  assert.deepEqual(app.catalogWrites, [])
  assert.equal(app.errors.length, 1)
})
