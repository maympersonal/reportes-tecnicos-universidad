// Prueba de navegador con datos ficticios: navegación, errores y recuperación.
// No usa cuentas ni modifica la base de datos. Requiere Node con WebSocket y Firefox.
// En terminales separadas, desde la raíz del proyecto:
//   node node_modules/next/dist/bin/next dev --webpack -H 127.0.0.1 -p 3100
//   mkdir -p /tmp/reportes-browser-profile
//   firefox --headless --no-remote --profile /tmp/reportes-browser-profile --remote-debugging-port 9222
//   node scripts/browser/estadisticas-ranking.mjs
// APP_URL y BROWSER_WS permiten usar otros puertos. Cierra el Firefox temporal al terminar.
// El TypeError simulado de RankingContent es esperado: comprueba el límite de errores.

const socket = new WebSocket(process.env.BROWSER_WS || 'ws://127.0.0.1:9222/session')
await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject })
let id = 0
const pending = new Map()
const animationErrors = []
socket.onmessage = ({data}) => {
  const msg = JSON.parse(data)
  if (msg.id) { const p = pending.get(msg.id); pending.delete(msg.id); msg.type === 'error' ? p.reject(msg) : p.resolve(msg.result) }
  else if(msg.method === 'log.entryAdded' && ['warn','error'].includes(msg.params.level)) {
    console.log('BROWSER', msg.params.text)
    if (/Only two keyframes/.test(msg.params.text)) animationErrors.push(msg.params.text)
  }
}
const call = (method, params = {}) => new Promise((resolve, reject) => { pending.set(++id, {resolve,reject}); socket.send(JSON.stringify({id, method, params})) })
await call('session.new', {capabilities:{}})
let context
try {
// Una pestaña nueva evita recoger errores almacenados de una ejecución anterior.
context = (await call('browsingContext.create', {type:'tab'})).context
await call('session.subscribe',{events:['log.entryAdded'],contexts:[context]})
const evalJS = async expression => { const r = await call('script.evaluate',{expression,target:{context},awaitPromise:true}); if(r.type === 'exception') console.log('EXCEPTION',JSON.stringify(r)); return r.result }
await call('script.addPreloadScript',{functionDeclaration:`() => {
 console.timeStamp = () => {};
 const original = window.fetch;
 window.fetch = async (input, options) => {
  const url = String(input);
  if (!url.startsWith('/api/')) return original(input, options);
  if (window.testFailure && url.includes(window.testFailure)) return new Response(JSON.stringify({error:'Fallo temporal de prueba'}),{status:500});
  const ranking = Array.from({length:8}, (_,i)=>({id:String(i),name:'Técnico '+i,cargo:'Soporte',resueltos:20-i,asignados:30-i,tiempoProm:3.5,estrellas:4,score:95-i*10,activo:true}));
  let data;
  if(url.includes('ranking')) data={items:window.testRenderFailure ? {} : ranking};
  else if(url.includes('resumen')) data={total:100,pendientes:20,enProceso:20,resueltos:50,cerrados:10,criticos:2,tiempoProm:3.5,activos:40,tasaResolucion:60,salud:50};
  else if(url.includes('por-mes')) data={items:['Jun','Jul','Ago','Sep','Oct','Nov'].map((label,i)=>({label,key:label,total:15+i,resueltos:10+i}))};
  else if(url.includes('por-tecnico')) data={items:ranking};
  else if(url.includes('por-tipo')||url.includes('por-area')) data={items:[{name:'Red',value:50},{name:'PC',value:30},{name:'Otros',value:20}]};
  else if(url.includes('notificaciones/pendientes')) data={items:[],count:window.testNotificationCount || 0};
  else data={items:[],count:0};
  return new Response(JSON.stringify(data),{status:200,headers:{'Content-Type':'application/json'}})
 };
 try { localStorage.setItem('srt-storage',JSON.stringify({version:1,state:{user:{id:'test',username:'test',name:'Prueba',role:'admin',permisos:[]},token:'test',view:'estadisticas',theme:'light'}})); } catch {}
}`})
await call('browsingContext.navigate',{context,url:process.env.APP_URL || 'http://127.0.0.1:3100',wait:'complete'})
console.log('LOADED')
await new Promise(r=>setTimeout(r,8000))


const sleep = ms => new Promise(r=>setTimeout(r,ms))
const check = async (label, expression) => {
 let result; for(let attempt=0;attempt<80;attempt++){ result=await evalJS(expression); if(result?.value===true) break; await sleep(500) }
 if (result?.value !== true) throw new Error(label+': '+JSON.stringify(result))
 console.log('PASS',label)
}
const click = text => evalJS(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===${JSON.stringify(text)})?.click()`)
const input = async (selector, value) => {
 await evalJS(`(() => { const el=document.querySelector(${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)}); el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true})); })()`)
 await sleep(3500)
}
for(let i=0;i<12;i++) {
 await click(i%2?'Estadísticas':'Ranking')
 await sleep(600)
 await check('navigation '+i, `document.querySelector('h1')?.textContent.includes('${i%2?'Estadísticas':'Ranking'}')`)
}
// Usa el sondeo real de 30 segundos: el error aparecía al llegar notificaciones.
for (const count of [1, 2]) {
 await evalJS(`window.testNotificationCount=${count}`)
 await check('notification polling '+count, `document.querySelector('button[aria-label="Notificaciones"] span')?.textContent === '${count}'`)
 await sleep(1000)
 if (animationErrors.length) throw new Error(animationErrors.join('\n'))
 await check('view survives notification '+count, "document.querySelector('h1')?.textContent.includes('Estadísticas')")
}
console.log('PASS notification animations')
await evalJS("window.testFailure='por-tipo'")
await input('#desde','2026-01-01')
await check('statistics load error', "document.body.innerText.includes('No se pudieron cargar los datos')")
await check('other charts preserved', "document.querySelectorAll('.recharts-wrapper').length >= 3")
await evalJS('window.testFailure=null')
await click('Reintentar'); await sleep(1000)
await check('statistics recovers', "!document.body.innerText.includes('No se pudieron cargar los datos') && document.querySelectorAll('.recharts-wrapper').length===4")
await click('Ranking'); await sleep(700)
await evalJS("window.testFailure='ranking'")
await input('input[placeholder*="Buscar técnico"]','técnico')
await check('ranking load error', "document.body.innerText.includes('No se pudieron cargar los datos')")
await check('no misleading empty state', "!document.body.innerText.includes('No se encontraron técnicos')")
await evalJS('window.testFailure=null'); await click('Reintentar'); await sleep(1000)
await check('ranking recovers', "!document.body.innerText.includes('No se pudieron cargar los datos') && document.body.innerText.includes('Técnico 0')")
await evalJS('window.testRenderFailure=true')
await input('input[placeholder*="Buscar técnico"]','fallo-render')
await check('render failure contained', "document.body.innerText.includes('No se pudo mostrar el ranking') && document.body.innerText.includes('Cerrar sesión')")
await evalJS('window.testRenderFailure=false'); await click('Volver a intentar'); await sleep(2000)
await check('render retry refetches', "document.querySelector('h1')?.textContent.includes('Ranking') && document.body.innerText.includes('Técnico 0')")
await sleep(8000)
await check('crown animation ends', "!document.getAnimations().some(a=>a.playState==='running' && a.effect?.getTiming().iterations===Infinity)")
console.log('DONE')
} finally {
 if (context) await call('browsingContext.close', {context})
 await call('session.end')
 socket.close()
}
