# Mapy

Myšlenkové mapy pro řízení projektů, úkolů a rozhodnutí. Funguje na Macu i iPadu
(Safari → Přidat do Docku / Přidat na plochu) a synchronizuje se mezi zařízeními.

## Co umí
- Více map, střed, barevné větve a vnořené položky.
- U položky stav, odpovědná osoba, termín, priorita a poznámka. Úkoly po termínu se zvýrazní.
- Pohled **Úkoly**: všechny úkoly ze všech map s filtry a rychlou úpravou.
- Pruh „K ověření / K rozhodnutí“ pod mapou.
- Šablony: projekt, porada, strategie, SWOT, rozhodnutí.
- Export do PDF (A4 na šířku, např. pro Freeform) a do Markdownu, záloha do JSON.
- Zpět/znovu, klávesové zkratky, přetahování větví, offline režim.

## Jak to funguje
Statická stránka (`index.html`, `app.js`, `styles.css`), žádný build.
Data jsou v `localStorage` a synchronizují se přes Supabase (projekt Snelda,
samostatná tabulka `mm_workspaces`, viz `supabase/schema.sql`).

Přístup k datům dává jen tajný klíč v odkazu (`?k=…`). Tabulka je pro veřejný klíč
zavřená, klient volá pouze funkce `mm_load` / `mm_save`, které klíč ověří, hlídají
velikost dat, počet zápisů za minutu a počet pracovních prostorů. V databázi je uložen
jen hash klíče.

## Lokálně
```
python3 -m http.server 4180 --directory .
```
