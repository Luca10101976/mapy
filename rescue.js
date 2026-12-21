// Záchrana: když aplikace při spuštění spadne, ukáže místo bílé obrazovky hlášku a cestu ven.
(function () {
  var shown = false;
  function show(msg) {
    if (shown || window.__mapyBooted) return; shown = true;
    var box = document.createElement('div');
    box.className = 'rescue';
    var h = document.createElement('h2'); h.textContent = 'Aplikace se nenačetla správně';
    var p = document.createElement('p'); p.textContent = 'Vaše mapy jsou uložené na serveru. Zkuste nejdřív „Načíst znovu“. Když to nepomůže, „Načíst mapy ze serveru“ – kopie z tohoto zařízení zůstane schovaná jako záloha.';
    var b1 = document.createElement('button'); b1.className = 'btn primary'; b1.textContent = 'Načíst znovu';
    b1.onclick = function () { location.reload(); };
    var b2 = document.createElement('button'); b2.className = 'btn outline'; b2.textContent = 'Načíst mapy ze serveru';
    b2.onclick = function () {
      try {
        var cur = localStorage.getItem('mm-ws-v1');
        if (cur) localStorage.setItem('mm-ws-backup-' + new Date().toISOString().slice(0, 16), cur);
        localStorage.removeItem('mm-ws-v1');
        localStorage.setItem('mm-meta-v1', JSON.stringify({ rev: 0, dirty: false }));
      } catch (e) { /* nic */ }
      location.reload();
    };
    var d = document.createElement('div'); d.className = 'rescue-acts'; d.appendChild(b1); d.appendChild(b2);
    var s = document.createElement('small'); s.textContent = 'Technický detail: ' + String(msg || '').slice(0, 300);
    box.appendChild(h); box.appendChild(p); box.appendChild(d); box.appendChild(s);
    document.body.appendChild(box);
  }
  window.addEventListener('error', function (e) { var m = e && (e.message || (e.error && e.error.message)); setTimeout(function () { show(m); }, 300); });
  window.addEventListener('load', function () { setTimeout(function () { if (!window.__mapyBooted) show('Aplikace nedokončila spuštění.'); }, 4000); });
})();
