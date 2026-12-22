// Fica entre o app e a internet: baixa os arquivos trancados, abre com a chave deste aparelho e entrega ao app.
// Guarda tudo trancado no aparelho: abre sem internet e so baixa de novo o que mudou.
'use strict';
importScripts('cofre.js');

var GUARDADOS = 'inkplan-1';
var CASCA = ['./', 'cofre.js', 'manifest.json', 'icone-180.png', 'icone-192.png', 'icone-512.png'];
var TIPOS = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', png: 'image/png', jpg: 'image/jpeg' };
var BASE = new URL('./', self.location).pathname;
var atual = null; // { ch, mapa } em uso

self.addEventListener('install', function (ev) {
  ev.waitUntil(caches.open(GUARDADOS).then(function (c) {
    return c.addAll(CASCA.map(function (u) { return new Request(u, { cache: 'reload' }); }));
  }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (ev) { ev.waitUntil(self.clients.claim()); });

self.addEventListener('fetch', function (ev) {
  var u = new URL(ev.request.url);
  if (ev.request.method !== 'GET' || u.origin !== self.location.origin || u.pathname.indexOf(BASE) !== 0) return;
  var rel = decodeURIComponent(u.pathname.slice(BASE.length));
  if (ev.request.mode === 'navigate' && (rel === '' || rel === 'index.html')) ev.respondWith(abreApp(ev));
  else if (rel === 'cofre.json' || rel === 'sw.js' || rel.indexOf('d/') === 0) return;
  else ev.respondWith(entrega(ev.request, rel));
});

function comPrazo(promessa, ms) {
  return Promise.race([promessa, new Promise(function (_, erro) { setTimeout(function () { erro(new Error('demorou')); }, ms); })]);
}
async function casca(pedido) { // tela de senha, icones: internet primeiro, senao o guardado
  var c = await caches.open(GUARDADOS);
  try {
    var r = await comPrazo(fetch(pedido, { cache: 'no-cache' }), 6000);
    if (r.ok) { await c.put(pedido, r.clone()); return r; }
  } catch (e) {}
  return (await c.match(pedido)) || Response.error();
}

async function trancado(id) { // arquivo trancado: o nome muda quando o conteudo muda, entao o guardado sempre serve
  var c = await caches.open(GUARDADOS), r = await c.match('d/' + id);
  if (r) return r.arrayBuffer();
  r = await fetch('d/' + id);
  if (!r.ok) throw new Error('faltou d/' + id);
  await c.put('d/' + id, r.clone());
  return r.arrayBuffer();
}
async function aberto(a, caminho) {
  var b = await Cofre.abrir(a.ch, caminho, a.mapa[caminho], await trancado(a.mapa[caminho]));
  if (!b) throw new Error('nao abriu ' + caminho);
  return new Response(b, { headers: { 'Content-Type': TIPOS[caminho.split('.').pop()] || 'application/octet-stream', 'Cache-Control': 'no-store' } });
}

async function cofreGuardado() { var r = await (await caches.open(GUARDADOS)).match('cofre.json'); return r ? r.json() : null; }

async function abreApp(ev) {
  var ch = null;
  try { ch = await Cofre.ler(); } catch (e) {}
  if (!ch) return casca(new Request('./'));
  var novo = null, c = await caches.open(GUARDADOS);
  try { var r = await comPrazo(fetch('cofre.json', { cache: 'no-store' }), 5000); if (r.ok) novo = await r.json(); } catch (e) {}
  if (novo) {
    var m = await Cofre.mapa(ch, novo);
    if (!m) return casca(new Request('./')); // a senha foi trocada: pede a nova
    try {
      var a = { ch: ch, mapa: m };
      // so troca de versao quando o codigo inteiro ja chegou
      await Promise.all(Object.keys(m).filter(function (k) { return /\.(html|js)$/.test(k); }).map(function (k) { return trancado(m[k]); }));
      var pagina = await aberto(a, 'index.html');
      await c.put('cofre.json', new Response(JSON.stringify(novo)));
      atual = a;
      ev.waitUntil(completa(m));
      return pagina;
    } catch (e) {}
  }
  atual = null;
  var velho = await emUso(ch);
  return velho ? aberto(velho, 'index.html').catch(function () { return casca(new Request('./')); }) : casca(new Request('./'));
}

async function emUso(ch) {
  if (atual) return atual;
  ch = ch || await Cofre.ler();
  var g = ch && await cofreGuardado(), m = g && await Cofre.mapa(ch, g);
  return m ? (atual = { ch: ch, mapa: m }) : null;
}

async function entrega(pedido, rel) {
  var a = null;
  try { a = await emUso(); } catch (e) {}
  if (a && a.mapa[rel]) { try { return await aberto(a, rel); } catch (e) { return Response.error(); } }
  return casca(pedido);
}

// Com o app ja aberto: baixa as imagens que faltam (para abrir sem internet) e apaga as de versoes antigas.
async function completa(m) {
  var ids = {}; Object.keys(m).forEach(function (k) { ids[m[k]] = 1; });
  for (var id in ids) { try { await trancado(id); } catch (e) { return; } }
  var c = await caches.open(GUARDADOS), lista = await c.keys();
  for (var i = 0; i < lista.length; i++) {
    var p = new URL(lista[i].url).pathname.slice(BASE.length);
    if (p.indexOf('d/') === 0 && !ids[p.slice(2)]) await c.delete(lista[i]);
  }
}
