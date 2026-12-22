// Abre o que o ferramentas/cofre.ps1 trancou. Usado pela tela de senha (index.html) e pelo sw.js.
// Senha -> PBKDF2-SHA256 -> duas chaves: "cifra" (AES-CBC) e "autentica" (HMAC-SHA256).
// O id de cada arquivo e o comeco do HMAC do conteudo: serve de nome, de IV e de prova de que abriu certo.
(function (g) {
  'use strict';
  var BANCO = 'inkplan-tranca', LOJA = 'chaves', sub = g.crypto && g.crypto.subtle, txt = new TextEncoder();

  function deHex(h) { var b = new Uint8Array(h.length / 2); for (var i = 0; i < b.length; i++) b[i] = parseInt(h.substr(i * 2, 2), 16); return b; }
  function emHex(b) { return Array.prototype.map.call(b, function (x) { return (x < 16 ? '0' : '') + x.toString(16); }).join(''); }
  function de64(s) { var t = atob(s), b = new Uint8Array(t.length); for (var i = 0; i < b.length; i++) b[i] = t.charCodeAt(i); return b; }

  async function chaves(senha, cofre) {
    var base = await sub.importKey('raw', txt.encode(senha.normalize('NFC').trim()), 'PBKDF2', false, ['deriveBits']);
    var mestra = await sub.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: de64(cofre.sal), iterations: cofre.voltas }, base, 256);
    var m = await sub.importKey('raw', mestra, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    var c = await sub.sign('HMAC', m, txt.encode('cifra')), a = await sub.sign('HMAC', m, txt.encode('autentica'));
    return { // chaves que o navegador usa mas nao deixa copiar
      cifra: await sub.importKey('raw', c, 'AES-CBC', false, ['decrypt']),
      autentica: await sub.importKey('raw', a, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    };
  }

  // null = senha errada ou arquivo estragado
  async function abrir(ch, caminho, id, dados) {
    var claro;
    try { claro = new Uint8Array(await sub.decrypt({ name: 'AES-CBC', iv: deHex(id) }, ch.cifra, dados)); } catch (e) { return null; }
    var nome = txt.encode(caminho + '\0'), tudo = new Uint8Array(nome.length + claro.length);
    tudo.set(nome); tudo.set(claro, nome.length);
    var prova = new Uint8Array(await sub.sign('HMAC', ch.autentica, tudo)).subarray(0, 16);
    return emHex(prova) === id ? claro : null;
  }

  async function mapa(ch, cofre) {
    var b = await abrir(ch, 'mapa', cofre.mapa.id, de64(cofre.mapa.dados));
    return b ? JSON.parse(new TextDecoder().decode(b)) : null;
  }

  function banco(modo, faz) {
    return new Promise(function (ok, erro) {
      var p = g.indexedDB.open(BANCO, 1);
      p.onupgradeneeded = function () { p.result.createObjectStore(LOJA); };
      p.onerror = function () { erro(p.error); };
      p.onsuccess = function () {
        var t = p.result.transaction(LOJA, modo), r = faz(t.objectStore(LOJA));
        t.oncomplete = function () { p.result.close(); ok(r.result); };
        t.onerror = t.onabort = function () { p.result.close(); erro(t.error); };
      };
    });
  }

  g.Cofre = {
    chaves: chaves, abrir: abrir, mapa: mapa,
    guardar: function (ch) { return banco('readwrite', function (l) { return l.put(ch, 'atual'); }); },
    ler: function () { return banco('readonly', function (l) { return l.get('atual'); }); }
  };
})(self);
