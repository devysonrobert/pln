export const catalogViewUri = "ui://pln-referencias/biblioteca-v1";
export const siteUrl = "https://pln-referencias-ze.josemenezes.chatgpt.site";

export const catalogViewHtml = String.raw`<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>PLN Referências</title>
<style>
:root {
  color-scheme: light;
  --app-bg: #f6f7f9;
  --surface: #ffffff;
  --surface-raised: #fafbfc;
  --text: #20242b;
  --muted: #67717e;
  --subtle: #697380;
  --line: #e5e7eb;
  --accent: #b6862c;
  --accent-strong: #8d6b27;
  --font-ui: var(--font-sans,Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif);
}
* { box-sizing: border-box; }
[hidden] { display: none !important; }
body { margin: 0; background: var(--app-bg); color: var(--text); font: 14px/1.5 var(--font-ui); -webkit-font-smoothing: antialiased; }
main { max-width: 1080px; margin: auto; padding: 24px; }
button,input,a { font: inherit; }
button,.link { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 40px; border: 1px solid var(--line); border-radius: 9px; padding: 9px 13px; background: var(--surface); box-shadow: 0 1px 2px #20242b05; color: var(--text); cursor: pointer; text-decoration: none; transition: background .16s,border-color .16s,transform .16s,box-shadow .16s; font-size: 13px; font-weight: 550; }
button:hover:not(:disabled),.link:hover { border-color: #cdd2d9; background: #f7f8fa; box-shadow: 0 2px 5px #20242b08; }
button:active:not(:disabled),.link:active { transform: scale(.98); }
button:focus-visible,a:focus-visible,input:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
button:disabled { opacity: .5; cursor: wait; }
button svg,.link svg { flex: none; }
.primary { background: #20242b; border-color: #20242b; box-shadow: 0 2px 4px #20242b12; color: #ffffff; font-weight: 650; }
.primary:hover:not(:disabled) { background: #343a43; border-color: #343a43; }
.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0,0,0,0); white-space: nowrap; border: 0; }
header { display: flex; justify-content: space-between; align-items: center; gap: 18px; padding-bottom: 23px; border-bottom: 1px solid var(--line); }
.brand { display: flex; gap: 20px; align-items: center; min-width: 0; }
.brand-logo { display: block; width: 138px; aspect-ratio: 552/148; flex: none; }
.brand-logo img { display: block; width: 100%; height: 100%; object-fit: contain; }
.brand-copy { padding-left: 20px; border-left: 1px solid var(--line); }
.eyebrow { font-size: 10px; letter-spacing: .12em; color: var(--subtle); text-transform: uppercase; font-weight: 600; }
h1 { font-size: 17px; font-weight: 600; letter-spacing: -.4px; line-height: 1.3; margin: 5px 0 0; }
h2 { font-size: 16px; font-weight: 600; margin: 0; letter-spacing: -.25px; }
p { line-height: 1.6; }
.muted { color: var(--muted); }
.panel-link { white-space: nowrap; font-size: 12px; padding: 9px 12px; }
.panel-link svg { color: var(--muted); }
.stats { display: flex; gap: 0; margin: 20px 0 25px; padding: 16px 4px; background: var(--surface); border: 1px solid var(--line); border-radius: 12px; box-shadow: 0 2px 8px #20242b04; }
.stat { flex: 1; display: flex; gap: 10px; align-items: center; padding: 0 18px; min-width: 0; }
.stat+.stat { border-left: 1px solid var(--line); }
.stat b { font-size: 21px; font-weight: 550; letter-spacing: -.65px; line-height: 1.2; font-variant-numeric: tabular-nums; }
.stat span { font-size: 12px; color: var(--muted); }
.section-head { display: flex; align-items: center; justify-content: space-between; gap: 15px; margin-bottom: 16px; }
.section-caption { font-size: 11px; color: var(--subtle); }
nav { display: inline-flex; gap: 3px; border: 1px solid var(--line); padding: 4px; background: #eef0f3; border-radius: 10px; }
nav button { border-color: transparent; background: transparent; box-shadow: none; color: var(--muted); min-height: 34px; padding: 6px 15px; font-size: 12px; }
nav button:hover:not(:disabled) { border-color: transparent; background: #ffffffb3; color: var(--text); box-shadow: none; }
nav button[aria-pressed=true],nav button[aria-pressed=true]:hover { background: #faf4e6; color: var(--text); border-color: #e9dfc8; box-shadow: 0 1px 3px #20242b06; }
form { display: flex; gap: 10px; align-items: stretch; }
label { flex: 1; min-width: 0; }
.search-field { display: flex; align-items: center; gap: 11px; padding: 0 14px; border: 1px solid #dce0e6; border-radius: 10px; background: var(--surface); color: var(--subtle); }
.search-field:focus-within { border-color: #b6862c; box-shadow: 0 0 0 3px #b6862c14; }
.search-field>svg { flex: none; }
input { min-width: 0; width: 100%; height: 46px; padding: 0; border: 0; outline: none !important; box-shadow: none; background: transparent; color: var(--text); font-size: 13px; }
input::placeholder { color: #707985; }
form .primary { min-width: 89px; padding-left: 18px; padding-right: 18px; }
#notice { min-height: 20px; margin: 19px 0 13px; color: var(--muted); font-size: 12px; }
#notice.error { color: #a93835; background: #fff4f3; padding: 11px 13px; border: 1px solid #f1d3d1; border-radius: 8px; }
.grid { display: grid; grid-template-columns: repeat(auto-fill,minmax(min(100%,225px),1fr)); gap: 14px; }
.card { padding: 19px; background: var(--surface); border: 1px solid var(--line); border-radius: 12px; box-shadow: 0 2px 8px #20242b04; min-width: 0; display: flex; flex-direction: column; align-items: flex-start; transition: border-color .16s,box-shadow .16s; }
.card:hover { border-color: #cfd4dc; box-shadow: 0 5px 16px #20242b08; }
.ref { font-size: 20px; font-weight: 650; letter-spacing: -.5px; color: var(--text); }
.card p { margin: 8px 0 12px; overflow-wrap: anywhere; font-size: 13px; }
.card .muted { font-size: 12px; }
.card .tags { display: flex; flex-wrap: wrap; gap: 5px; margin: 0 0 7px; }
.card .tag { margin: 0; }
.tag { display: inline-block; font-size: 11px; padding: 3px 8px; border: 1px solid var(--line); border-radius: 5px; background: #f5f6f8; color: #5e6875; letter-spacing: .01em; }
.card button { padding: 6px 10px; margin-top: auto; font-size: 12px; min-height: 34px; }
.empty { padding: 42px 24px; text-align: center; border: 1px solid var(--line); border-radius: 13px; grid-column: 1/-1; background: var(--surface); }
.empty b { font-size: 18px; font-weight: 550; letter-spacing: -.4px; }
.empty p { font-size: 13px; max-width: 370px; margin: 10px auto 0; }
.footer { display: flex; align-items: start; gap: 10px; margin-top: 26px; padding-top: 18px; border-top: 1px solid var(--line); font-size: 11px; line-height: 1.6; color: var(--subtle); }
.footer svg { flex: none; margin-top: 1px; color: var(--muted); }
.pager { display: flex; gap: 12px; align-items: center; justify-content: flex-end; margin: 20px 0 0; font-size: 12px; color: var(--muted); }
.pager button { font-size: 12px; min-height: 35px; }
dialog { max-width: 560px; width: calc(100% - 32px); max-height: calc(100dvh - 40px); border: 1px solid var(--line); border-radius: 15px; padding: 26px; background: var(--surface); box-shadow: 0 24px 72px #20242b26; color: var(--text); }
dialog::backdrop { background: #20242b60; backdrop-filter: blur(3px); }
dialog h2 { font-size: 20px; line-height: 1.35; overflow-wrap: anywhere; }
dl { display: grid; grid-template-columns: 100px minmax(0,1fr); gap: 12px 20px; margin: 23px 0; font-size: 13px; }
dt { color: var(--subtle); }
dd { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
#close-detail { float: right; min-width: 88px; }
@media(max-width:650px) {
  main { padding: 20px; }
  .brand { gap: 14px; }
  .brand-logo { width: 118px; }
  .brand-copy { padding-left: 14px; }
  .eyebrow { font-size: 9px; }
  h1 { font-size: 15px; }
  .panel-link { font-size: 0; gap: 0; padding: 10px; min-width: 40px; }
  .panel-link svg { width: 17px; height: 17px; }
  .stat { padding: 0 13px; gap: 8px; }
  .stat b { font-size: 20px; }
  .stat span { font-size: 11px; }
  .section-caption { display: none; }
}
@media(max-width:420px) {
  main { padding: 16px; }
  header { gap: 10px; padding-bottom: 19px; }
  .brand { gap: 12px; }
  .brand-logo { width: 100px; }
  .brand-copy { padding-left: 12px; }
  h1 { max-width: 125px; font-size: 14px; }
  .eyebrow { letter-spacing: .08em; font-size: 8px; }
  .stats { margin: 18px 0 20px; padding: 13px 0; }
  .stat { padding: 0 11px; gap: 6px; flex-direction: column; align-items: flex-start; }
  .stat b { font-size: 20px; }
  .stat span { font-size: 11px; }
  .search-field { padding: 0 11px; gap: 8px; }
  .search-field svg { width: 16px; }
  .search-field input { font-size: 12px; }
  form { gap: 8px; }
  form .primary { min-width: 70px; padding: 8px 12px; font-size: 12px; }
  .grid { grid-template-columns: 1fr; }
  .empty { padding: 34px 20px; }
  .empty b { font-size: 17px; }
  .pager { justify-content: center; gap: 10px; }
  dialog { padding: 22px; }
  dl { grid-template-columns: 85px minmax(0,1fr); gap: 11px 14px; }
}
@media(prefers-reduced-motion:reduce) { *,*::before,*::after { transition: none !important; animation: none !important; } }
</style></head><body><main id="root"><header><div class="brand"><span class="brand-logo"><img src="data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9Ijc3IDk1IDU1MiAxNDgiIHJvbGU9ImltZyIgYXJpYS1sYWJlbD0iUExOIENvbmZlY8Onw7VlcyBMdGRhIj48dGl0bGU+UExOIENvbmZlY8Onw7VlcyBMdGRhPC90aXRsZT48cGF0aCBmaWxsPSIjMDAwIiBmaWxsLXJ1bGU9ImV2ZW5vZGQiIGQ9Ik0xMjguMDAwLDIzNS40NDVDMTI4LjAwMCwyMzUuMTQwIDEyOS4zNTAsMjMxLjcxOCAxMzEuMDAwLDIyNy44NDBDMTMyLjY1MCwyMjMuOTYzIDEzNC4wMDAsMjIwLjMyMCAxMzQuMDAwLDIxOS43NDZDMTM0LjAwMCwyMTguNTQyIDEzOC45MDAsMjA0Ljg1MyAxNDMuMTE5LDE5NC4yNzNDMTQ0LjcwMywxOTAuMjk4IDE0Ni4wMDAsMTg2Ljg0MiAxNDYuMDAwLDE4Ni41OTNDMTQ2LjAwMCwxODYuMzQzIDE0Mi41MTIsMTg0LjQ2MyAxMzguMjUwLDE4Mi40MTVDMTMwLjQzNSwxNzguNjU5IDEyNC42NzQsMTc1LjE3OSAxMjAuMTgyLDE3MS41MDBDMTE2LjE3NiwxNjguMjIwIDEwNS4yNzQsMTU2Ljc2MCAxMDIuNTgxLDE1My4wMDBDOTUuODE5LDE0My41NTcgODguMDE3LDEyNS42MjEgODUuNDQ4LDExMy42MTRDODQuNjExLDEwOS43MDEgODMuNjYyLDEwNS4yNjMgODMuMzM4LDEwMy43NTBMODIuNzUwLDEwMS4wMDAgMTQxLjg0MSwxMDEuMDAwQzIwOC40MjMsMTAxLjAwMCAyMTYuNTg0LDEwMS41NzQgMjMxLjI1NiwxMDcuMjkzQzI0My4wOTEsMTExLjkwNiAyNDkuNjI1LDExNS45ODAgMjU3LjAxMCwxMjMuMzQ4QzI2NC4xOTEsMTMwLjUxNCAyNjcuNjU2LDEzNS42MzMgMjcxLjE2MSwxNDQuMjUzQzI3My4xNDAsMTQ5LjExOSAyNzQuMDM5LDE1MC4xODMgMjc3LjAwMCwxNTEuMTYwQzI4NC4wMjEsMTUzLjQ3NyAyOTIuNDIyLDE2MS41MzAgMjk2LjU0NSwxNjkuODk2QzMwMy4yMzYsMTgzLjQ3MyAzMDEuMTAwLDIwNS42MDggMjkxLjc4NywyMTkuMTk4TDI4OS45MzgsMjIxLjg5NiAyODYuMjE5LDIxOS42OThDMjcyLjg3MSwyMTEuODA5IDI0OS4wNDIsMjA1Ljk3OSAyMzUuODAzLDIwNy4zNjNDMjIwLjA0NSwyMDkuMDEwIDIwNy4yNTMsMjEzLjg2MiAxOTUuODkyLDIyMi41MDJDMTg3LjM4NywyMjguOTcwIDE4NS45OTEsMjI5LjM1OSAxODguOTQzLDIyNC40MzdDMTkwLjI0MiwyMjIuMjcyIDE5MS44OTMsMjE5LjM5OCAxOTIuNjEyLDIxOC4wNTFDMTk1LjA5MCwyMTMuNDA5IDIwNi4yNDcsMjAxLjkwNyAyMTIuMTgyLDE5Ny44NzdDMjE1LjQ1NCwxOTUuNjU0IDIyMS4zNjUsMTkyLjY3OCAyMjUuMzE2LDE5MS4yNjJDMjMxLjQ1OCwxODkuMDYxIDIzNC4yNDEsMTg4LjY3OCAyNDQuNTAwLDE4OC42MjFDMjU0LjU3MCwxODguNTY0IDI1Ny45NTgsMTg4Ljk3MiAyNjUuNTY4LDE5MS4xNTdDMjcwLjU1NSwxOTIuNTg5IDI3Ni4xMjcsMTk0LjUzMiAyNzcuOTUwLDE5NS40NzRDMjgwLjY3NiwxOTYuODg0IDI4MS40MTcsMTk2Ljk1MCAyODIuMTE4LDE5NS44NDRDMjgzLjgzOCwxOTMuMTMyIDI4NC4yMzYsMTg3LjYzNCAyODMuMDg1LDE4Mi40ODhDMjgxLjA5MSwxNzMuNTgxIDI3My41NjUsMTY2Ljg0NiAyNjMuNzI4LDE2NS4xNjZDMjU5Ljc1NiwxNjQuNDg4IDI1OS42MTEsMTY0LjMyMyAyNTguNDQ4LDE1OS4xNTdDMjU0LjI3MCwxNDAuNjA5IDIzNy40MTIsMTI1LjQwNiAyMTYuMDAwLDEyMC44NzdDMjA4LjQ2NywxMTkuMjgzIDIwMS42NjAsMTE5LjA3NCAxNTYuMTQzLDExOS4wMzlDMTE1LjQyMSwxMTkuMDA4IDEwNC44OTksMTE5LjI1OSAxMDUuMzMzLDEyMC4yNTBDMTA1LjYzMywxMjAuOTM4IDEwNy4xOTMsMTI0LjY1MCAxMDguODAwLDEyOC41MDBDMTEyLjU2MywxMzcuNTIxIDExNi4zMDEsMTQyLjk3OSAxMjQuMjEyLDE1MS4wMDhDMTMxLjAzOCwxNTcuOTM1IDEzMy41MjMsMTU5Ljg1NiAxNDEuNDY2LDE2NC4zNDVDMTYwLjA1MSwxNzQuODQ5IDE5NC43MDYsMTc4LjA1MCAyMDcuNjU4LDE3MC40NjFDMjE0LjY3MCwxNjYuMzUxIDIxNy4zMTksMTU4LjE4OSAyMTMuNTIyLDE1Mi4zOTNDMjEwLjMzNiwxNDcuNTMwIDIwNC45MzcsMTQ2LjA0NiAxOTAuMzM5LDE0Ni4wMjJMMTc3LjE3OCwxNDYuMDAwIDE3NC40NzEsMTU0LjUwMEMxNzIuMDg5LDE2MS45ODEgMTcxLjQ4NCwxNjMuMDAwIDE2OS40MTksMTYzLjAwMEMxNjYuOTczLDE2My4wMDAgMTU3LjEwOCwxNTkuNDQ5IDE1NS42NzQsMTU4LjA1M0MxNTQuODQ2LDE1Ny4yNDYgMTU3Ljc5NCwxNDcuMDA5IDE2Mi4yNjMsMTM1LjE3NEwxNjQuNjUyLDEyOC44NDggMTg1LjgwMSwxMjguOTU5QzIwMC45NzgsMTI5LjAzOSAyMDguMDU0LDEyOS40NjEgMjEwLjg2MSwxMzAuNDUxQzIyNS4zMjgsMTM1LjU1NSAyMzEuMzYxLDE0My43ODMgMjMxLjQyNywxNTguNTAwQzIzMS40NTgsMTY1LjMwNSAyMzEuMDM3LDE2Ny4zNzMgMjI4LjYxMywxNzIuMzQ3QzIyMS44MDcsMTg2LjMxMSAyMDQuMTQxLDE5My4wMjggMTc3Ljg3MSwxOTEuNjQzQzE3MS40NzUsMTkxLjMwNiAxNjUuNTA5LDE5MC43NDkgMTY0LjYxNCwxOTAuNDA1QzE2My4zNjgsMTg5LjkyNyAxNjIuNDAzLDE5MS4xMDEgMTYwLjQ5MywxOTUuNDE5QzE1OS4xMjIsMTk4LjUyMCAxNTguMDAwLDIwMS43NTAgMTU4LjAwMCwyMDIuNTk4QzE1OC4wMDAsMjAzLjQ0NiAxNTYuNjc3LDIwNy4zNzAgMTU1LjA2MCwyMTEuMzIwQzE1My40NDQsMjE1LjI2OSAxNTEuNjEwLDIyMC40NzIgMTUwLjk4NiwyMjIuODgyQzE1MC4zNjIsMjI1LjI5MyAxNDkuNDM1LDIyNy45OTMgMTQ4LjkyNiwyMjguODgyQzE0OC40MTcsMjI5Ljc3MiAxNDcuNTYyLDIzMS43MzggMTQ3LjAyNSwyMzMuMjUwQzE0Ni4wNTgsMjM1Ljk3NSAxNDUuOTY3LDIzNi4wMDAgMTM3LjAyNSwyMzYuMDAwQzEzMi4wNjEsMjM2LjAwMCAxMjguMDAwLDIzNS43NTAgMTI4LjAwMCwyMzUuNDQ1Wk0zMzkuMzk1LDIzNC41NzBDMzM1Ljk2NiwyMzMuMDc4IDMzNS4wMzQsMjMwLjgyNCAzMzUuMDE0LDIyMy45NzNDMzM0Ljk5NywyMTguNDM2IDMzNi44OTksMjE1LjUxOSAzNDEuNTE5LDIxMy45OTRDMzQ0LjUxNiwyMTMuMDA1IDM0NS41MDYsMjEzLjExMSAzNDguMjYzLDIxNC43MjFDMzUyLjA4NCwyMTYuOTUzIDM1Mi45MjgsMjE5LjUyNCAzNTAuMDgzLDIyMC4yNjhDMzQ4LjY5MiwyMjAuNjMyIDM0Ny44ODQsMjIwLjIwOCAzNDcuNDY3LDIxOC44OTdDMzQ2Ljc4NiwyMTYuNzUxIDM0My4wNjMsMjE2LjMzNyAzNDEuMjAwLDIxOC4yMDBDMzQwLjU0MCwyMTguODYwIDM0MC4wMDAsMjIxLjcxNSAzNDAuMDAwLDIyNC41NDVDMzQwLjAwMCwyMzAuNzkzIDM0Mi40NTEsMjMzLjg5OSAzNDUuOTE3LDIzMi4wNDVDMzQ3LjA2MywyMzEuNDMxIDM0OC4wMDAsMjMwLjQ5NSAzNDguMDAwLDIyOS45NjVDMzQ4LjAwMCwyMjguOTE0IDM1MS4yOTcsMjI4LjYzMCAzNTIuMjY0LDIyOS41OThDMzUzLjM3MSwyMzAuNzA1IDM1MS43NzgsMjMzLjA2MyAzNDguOTI4LDIzNC41MzdDMzQ1LjQ3NywyMzYuMzIyIDM0My40MzYsMjM2LjMyOSAzMzkuMzk1LDIzNC41NzBaTTM2MC4zNTcsMjM1LjAwOEMzNTYuNzg2LDIzMy41NjcgMzU1LjAwMCwyMjkuOTg5IDM1NS4wMDAsMjI0LjI3N0MzNTUuMDAwLDIyMC4yOTkgMzU1LjUwMiwyMTguNDk4IDM1Ny4wNDAsMjE2Ljk2MEMzNjMuMjg4LDIxMC43MTIgMzcyLjAyNiwyMTMuNTA3IDM3My40MTYsMjIyLjE5OEMzNzQuOTUxLDIzMS43OTggMzY4LjM3OSwyMzguMjQ2IDM2MC4zNTcsMjM1LjAwOFpNMzY4LjgyMCwyMjYuNDgxQzM2OS4yOTgsMjIwLjgwNiAzNjguMzA1LDIxOC4xMTUgMzY1LjQ3MiwyMTcuNDA0QzM2Mi4yNTQsMjE2LjU5NiAzNjAuMzcwLDIxOC4yMTYgMzU5LjU3MSwyMjIuNDc2QzM1OC42OTYsMjI3LjEzNiAzNTkuODM2LDIzMC45OTYgMzYyLjM3OCwyMzEuOTg1QzM2NS42OTAsMjMzLjI3MyAzNjguNDQ1LDIzMC45MTkgMzY4LjgyMCwyMjYuNDgxWk00NDEuODMxLDIzNC40NzBDNDM4LjQ3NywyMzIuNjQ5IDQzNi42MTAsMjI3LjI2NiA0MzcuNTAyLDIyMS45ODZDNDM4LjY4NSwyMTQuOTg2IDQ0Ni41MzQsMjExLjQ5OSA0NTIuNDIxLDIxNS4zNTZDNDU1LjMzNywyMTcuMjY3IDQ1NS43NzQsMjE5LjQ4OSA0NTMuNDEyLDIyMC4zOTVDNDUyLjQ0NywyMjAuNzY2IDQ1MS4xNDEsMjIwLjE2MSA0NTAuMDgxLDIxOC44NTJDNDQ4Ljc3OCwyMTcuMjQzIDQ0Ny42OTMsMjE2Ljg2MCA0NDUuNzg4LDIxNy4zMzhDNDQzLjA3NCwyMTguMDE5IDQ0Mi4wMzYsMjIwLjMzMiA0NDIuMDE0LDIyNS43NTBDNDQyLjAwMCwyMjguOTAxIDQ0NC44MjUsMjMzLjAwMCA0NDcuMDEwLDIzMy4wMDBDNDQ3LjU2NSwyMzMuMDAwIDQ0OC43OTAsMjMyLjEwMCA0NDkuNzMyLDIzMS4wMDBDNDUxLjU1NSwyMjguODcxIDQ1My41MjEsMjI4LjQxNiA0NTQuNDQ0LDIyOS45MTBDNDU1LjQ5NSwyMzEuNjA5IDQ1My44NTAsMjMzLjg1NyA0NTAuNzcxLDIzNC45MzBDNDQ2Ljc4MCwyMzYuMzIxIDQ0NS4wNzgsMjM2LjIzNCA0NDEuODMxLDIzNC40NzBaTTQ2Mi4zNjQsMjM0LjgzMEM0NTkuNDk5LDIzMy40NDMgNDU4LjAwMCwyMjkuODU2IDQ1OC4wMDAsMjI0LjM4N0M0NTguMDAwLDIxOC41NTMgNDU5LjM0NSwyMTYuMTcyIDQ2My42NTcsMjE0LjM3MEM0NjYuODE3LDIxMy4wNTAgNDY3LjUwOCwyMTMuMDgyIDQ3MC44MjcsMjE0LjcwNEM0NzQuOTE2LDIxNi43MDQgNDc2LjM5MSwyMjAuMDAwIDQ3My4xOTYsMjIwLjAwMEM0NzIuMTIzLDIyMC4wMDAgNDcwLjY4NSwyMTkuMzI1IDQ3MC4wMDAsMjE4LjUwMEM0NjYuNzk1LDIxNC42MzkgNDYyLjAwMCwyMTguNjY4IDQ2Mi4wMDAsMjI1LjIyM0M0NjIuMDAwLDIyOS44MTUgNDY0LjgxNCwyMzMuMTIzIDQ2OC4wMTAsMjMyLjI4N0M0NjkuMTk4LDIzMS45NzcgNDcwLjQwNCwyMzEuMTEwIDQ3MC42OTIsMjMwLjM2MUM0NzEuMzg2LDIyOC41NTIgNDc1LjAwMCwyMjguNjA4IDQ3NS4wMDAsMjMwLjQyN0M0NzUuMDAwLDIzMi41NzYgNDcwLjA4MywyMzYuMDA5IDQ2Ny4xMTUsMjM1LjkzMkM0NjUuNjc3LDIzNS44OTUgNDYzLjUzOSwyMzUuMzk5IDQ2Mi4zNjQsMjM0LjgzMFpNNDgyLjA1MSwyMzQuNTczQzQ3OC45NDUsMjMyLjg1MyA0NzguMTU4LDIzMC44MDMgNDc4LjA3MCwyMjQuMjA1QzQ3OC4wMTMsMjE5Ljg4NCA0NzguNDQ0LDIxOC40NjUgNDgwLjQxNCwyMTYuNDk1QzQ4My43OTksMjEzLjExMCA0ODcuMTQwLDIxMi41MDcgNDkxLjE0MiwyMTQuNTU4QzQ5NS42MTMsMjE2Ljg1MCA0OTUuOTY3LDIxNy41NTEgNDk1Ljk4NSwyMjQuMTY4QzQ5Ni4wMDQsMjMxLjI5MSA0OTUuNDQ2LDIzMi43MTggNDkxLjkyOCwyMzQuNTM3QzQ4OC40NDQsMjM2LjMzOSA0ODUuMjYxLDIzNi4zNTEgNDgyLjA1MSwyMzQuNTczWk00OTAuMDAwLDIzMS4wMDBDNDkyLjE4NywyMjguODEzIDQ5Mi42MzYsMjIzLjgwMiA0OTEuMDI1LDIxOS41NjVDNDkwLjI4MiwyMTcuNjEyIDQ4OS4zNDYsMjE3LjAwMCA0ODcuMTAyLDIxNy4wMDBDNDg0LjYxMCwyMTcuMDAwIDQ4My45NzMsMjE3LjU1MSA0ODIuOTc4LDIyMC41NjVDNDgxLjU1MSwyMjQuODkwIDQ4Mi40NTgsMjMwLjU4MyA0ODQuNzkwLDIzMS45NDJDNDg3LjIwNywyMzMuMzUxIDQ4Ny43NDYsMjMzLjI1NCA0OTAuMDAwLDIzMS4wMDBaTTUyMi4yNTAsMjM0LjUwOUM1MjAuNDYyLDIzMy43MzIgNTE5LjAwMCwyMzIuNjExIDUxOS4wMDAsMjMyLjAxN0M1MTkuMDAwLDIzMC4wNTMgNTIxLjc5OCwyMjkuODIyIDUyNC40NjAsMjMxLjU2NkM1MjYuNTcwLDIzMi45NDggNTI3LjU2MiwyMzMuMDY1IDUyOS41NDEsMjMyLjE2M0M1MzMuMzI3LDIzMC40MzggNTMyLjU2OSwyMjguMjI5IDUyNy43NTAsMjI2Ljk0NkM1MjIuMTUxLDIyNS40NTUgNTIwLjAwMCwyMjMuMzkyIDUyMC4wMDAsMjE5LjUxNEM1MjAuMDAwLDIxNi4zNjggNTIxLjIwMSwyMTUuMjQyIDUyNi4zMDYsMjEzLjYwMUM1MjguNDAwLDIxMi45MjcgNTM1LjAwMCwyMTUuNDI0IDUzNS4wMDAsMjE2Ljg5MEM1MzUuMDAwLDIxOC41MjYgNTMyLjkwNSwyMTkuMzA1IDUzMS43MTMsMjE4LjExM0M1MzAuMDIwLDIxNi40MjAgNTI1LjMwNiwyMTYuNzYwIDUyNC41OTAsMjE4LjYyN0M1MjMuNzExLDIyMC45MTYgNTI1Ljc2NiwyMjMuMDAwIDUyOC45MDAsMjIzLjAwMEM1MzIuNzkxLDIyMy4wMDAgNTM2LjAwMywyMjUuNjMyIDUzNS45ODUsMjI4LjgwN0M1MzUuOTQ5LDIzNS4xMDQgNTI5LjY0MiwyMzcuNzIyIDUyMi4yNTAsMjM0LjUwOVpNMzc4LjAwMCwyMjQuNTAwQzM3OC4wMDAsMjE0LjI2OCAzNzguMDU4LDIxNC4wMDAgMzgwLjI1NywyMTQuMDAwQzM4Mi40MzAsMjE0LjAwMCAzODYuMjAzLDIxOC44MjYgMzg5LjY0MCwyMjYuMDAwQzM5MC42OTQsMjI4LjIwMCAzOTAuODQ3LDIyNy42MjIgMzkwLjkxOSwyMjEuMTgwQzM5MC45OTYsMjE0LjE4MiAzOTEuMDk5LDIxMy44NzUgMzkzLjI1MCwyMTQuMTgwQzM5NS4zOTQsMjE0LjQ4NSAzOTUuNTEzLDIxNC45ODIgMzk1Ljc4NSwyMjQuNzUwTDM5Ni4wNzAsMjM1LjAwMCAzOTMuNTU5LDIzNS4wMDBDMzkxLjU3NywyMzUuMDAwIDM5MC4yMzMsMjMzLjcxNyAzODcuMTcwLDIyOC45MDBDMzgyLjkxMCwyMjIuMTk5IDM4Mi4wMDAsMjIyLjQ5NSAzODIuMDAwLDIzMC41ODJDMzgyLjAwMCwyMzQuMzMzIDM4MS42OTgsMjM1LjAwMCAzODAuMDAwLDIzNS4wMDBDMzc4LjEyNywyMzUuMDAwIDM3OC4wMDAsMjM0LjMzMyAzNzguMDAwLDIyNC41MDBaTTQwMS4wMDAsMjI0LjUwMEw0MDEuMDAwLDIxNC4wMDAgNDA4LjUwMCwyMTQuMDAwQzQxNC41MDAsMjE0LjAwMCA0MTYuMDAwLDIxNC4zMDAgNDE2LjAwMCwyMTUuNTAwQzQxNi4wMDAsMjE2LjY1MiA0MTQuNzIyLDIxNy4wMDAgNDEwLjUwMCwyMTcuMDAwQzQwNS4wNzksMjE3LjAwMCA0MDUuMDAwLDIxNy4wNDIgNDA1LjAwMCwyMTkuOTQzQzQwNS4wMDAsMjIyLjY4OSA0MDUuMjgzLDIyMi45MDUgNDA5LjI1MCwyMjMuMTkzQzQxMi4yMjQsMjIzLjQwOCA0MTMuNTAwLDIyMy45NTAgNDEzLjUwMCwyMjUuMDAwQzQxMy41MDAsMjI2LjA1MCA0MTIuMjI0LDIyNi41OTIgNDA5LjI1MCwyMjYuODA3QzQwNS4wMjEsMjI3LjExNCA0MDUuMDAwLDIyNy4xMzQgNDA1LjAwMCwyMzEuMDU3QzQwNS4wMDAsMjM0LjMzMyA0MDQuNjYyLDIzNS4wMDAgNDAzLjAwMCwyMzUuMDAwQzQwMS4xMjcsMjM1LjAwMCA0MDEuMDAwLDIzNC4zMzMgNDAxLjAwMCwyMjQuNTAwWk00MTkuMDAwLDIyNC41MDBMNDE5LjAwMCwyMTQuMDAwIDQyNi41MDAsMjE0LjAwMEM0MzIuNTAwLDIxNC4wMDAgNDM0LjAwMCwyMTQuMzAwIDQzNC4wMDAsMjE1LjUwMEM0MzQuMDAwLDIxNi42MzMgNDMyLjc3OCwyMTcuMDAwIDQyOS4wMDAsMjE3LjAwMEM0MjQuMTExLDIxNy4wMDAgNDI0LjAwMCwyMTcuMDY3IDQyNC4wMDAsMjIwLjAwMEM0MjQuMDAwLDIyMi44MjYgNDI0LjIyOSwyMjMuMDAwIDQyNy45NDEsMjIzLjAwMEM0MzIuMTEwLDIyMy4wMDAgNDM0LjE4NywyMjQuNjM0IDQzMS44NzgsMjI2LjA5NkM0MzEuMTIwLDIyNi41NzcgNDI5LjAzOCwyMjYuOTc2IDQyNy4yNTAsMjI2Ljk4NUM0MjQuNDU0LDIyNi45OTggNDI0LjAwMCwyMjcuMzQ5IDQyNC4wMDAsMjI5LjUwMEM0MjQuMDAwLDIzMS44MzMgNDI0LjMzMywyMzIuMDAwIDQyOS4wMDAsMjMyLjAwMEM0MzIuNzc4LDIzMi4wMDAgNDM0LjAwMCwyMzIuMzY3IDQzNC4wMDAsMjMzLjUwMEM0MzQuMDAwLDIzNC43MDAgNDMyLjUwMCwyMzUuMDAwIDQyNi41MDAsMjM1LjAwMEw0MTkuMDAwLDIzNS4wMDAgNDE5LjAwMCwyMjQuNTAwWk01MDEuMDAwLDIyNC41MDBMNTAxLjAwMCwyMTQuMDAwIDUwOC41MDAsMjE0LjAwMEM1MTQuNTAwLDIxNC4wMDAgNTE2LjAwMCwyMTQuMzAwIDUxNi4wMDAsMjE1LjUwMEM1MTYuMDAwLDIxNi42NTQgNTE0LjcxNSwyMTcuMDAwIDUxMC40MzQsMjE3LjAwMEM1MDQuOTUxLDIxNy4wMDAgNTA0Ljg3MiwyMTcuMDQxIDUwNS4xODQsMjE5Ljc1MEM1MDUuNDY4LDIyMi4yMTggNTA1Ljk0MiwyMjIuNTMyIDUwOS44MTIsMjIyLjgxMUM1MTMuMjI4LDIyMy4wNTcgNTE0LjA1NywyMjMuNDcyIDUxMy44MDMsMjI0LjgxMUM1MTMuNTc0LDIyNi4wMTggNTEyLjI3MiwyMjYuNTg4IDUwOS4yNDEsMjI2LjgwN0M1MDUuNTIyLDIyNy4wNzcgNTA1LjAwMCwyMjcuNDA5IDUwNS4wMDAsMjI5LjUwNUM1MDUuMDAwLDIzMS42NzggNTA1LjQ3MCwyMzEuOTIzIDUxMC4xNzEsMjMyLjE5OEM1MTMuMTg2LDIzMi4zNzQgNTE1LjUxNSwyMzMuMDIxIDUxNS43NTUsMjMzLjc1MEM1MTYuMDYwLDIzNC42NzYgNTE0LjIwMywyMzUuMDAwIDUwOC41ODMsMjM1LjAwMEw1MDEuMDAwLDIzNS4wMDAgNTAxLjAwMCwyMjQuNTAwWk01NDguMDAwLDIyNC41MDBDNTQ4LjAwMCwyMTQuNjY3IDU0OC4xMjcsMjE0LjAwMCA1NTAuMDAwLDIxNC4wMDBDNTUxLjg1MSwyMTQuMDAwIDU1Mi4wMDAsMjE0LjY2NyA1NTIuMDAwLDIyMi45NDVMNTUyLjAwMCwyMzEuODkwIDU1Ni42NzIsMjMyLjE5NUM1NTkuMjgzLDIzMi4zNjYgNTYxLjUyNSwyMzMuMDUxIDU2MS43NTUsMjMzLjc1MEM1NjIuMDU4LDIzNC42NzEgNTYwLjMwMywyMzUuMDAwIDU1NS4wODMsMjM1LjAwMEw1NDguMDAwLDIzNS4wMDAgNTQ4LjAwMCwyMjQuNTAwWk01NjguMDAwLDIyNi4wMDBMNTY4LjAwMCwyMTcuMDAwIDU2NC40MTcsMjE3LjAwMEM1NjEuOTk2LDIxNy4wMDAgNTYwLjk2OCwyMTYuNTk0IDU2MS4yNDcsMjE1Ljc1MEM1NjEuNTI2LDIxNC45MDkgNTY0LjUwMCwyMTQuNDA1IDU3MC4zMzEsMjE0LjIxMUM1NzcuNTkzLDIxMy45NjkgNTc5LjAwMCwyMTQuMTcyIDU3OS4wMDAsMjE1LjQ2MUM1NzkuMDAwLDIxNi41MDQgNTc4LjAzNCwyMTcuMDAwIDU3Ni4wMDAsMjE3LjAwMEw1NzMuMDAwLDIxNy4wMDAgNTczLjAwMCwyMjYuMDAwQzU3My4wMDAsMjM0LjkzMyA1NzIuOTgxLDIzNS4wMDAgNTcwLjUwMCwyMzUuMDAwQzU2OC4wMTksMjM1LjAwMCA1NjguMDAwLDIzNC45MzMgNTY4LjAwMCwyMjYuMDAwWk01ODIuMDAwLDIyNC41MDBMNTgyLjAwMCwyMTQuMDAwIDU4Ny44NjUsMjE0LjAwMEM1OTIuMjg1LDIxNC4wMDAgNTk0LjM4MCwyMTQuNTExIDU5Ni4zNjUsMjE2LjA3M0M1OTguNzIzLDIxNy45MjggNTk5LjAwMCwyMTguODIwIDU5OS4wMDAsMjI0LjU3M0M1OTkuMDAwLDIzMy4zNTcgNTk3LjM0NiwyMzUuMDAwIDU4OC41MDAsMjM1LjAwMEw1ODIuMDAwLDIzNS4wMDAgNTgyLjAwMCwyMjQuNTAwWk01OTQuMTIyLDIzMC4zNTNDNTk0LjkxMywyMjkuNDAwIDU5NS40MTUsMjI2Ljc3OCA1OTUuMzEzLDIyNC4xMzlDNTk1LjExNCwyMTguOTk2IDU5My4yOTYsMjE3LjAwMCA1ODguODA5LDIxNy4wMDBMNTg2LjAwMCwyMTcuMDAwIDU4Ni4wMDAsMjI0LjUwMEw1ODYuMDAwLDIzMi4wMDAgNTg5LjM3OCwyMzIuMDAwQzU5MS4yOTQsMjMyLjAwMCA1OTMuMzQ2LDIzMS4yODcgNTk0LjEyMiwyMzAuMzUzWk02MDMuNDkwLDIzMC43NTBDNjA3Ljk2MCwyMTcuMTIwIDYwOS40ODQsMjE0LjAwMCA2MTEuNjcyLDIxNC4wMDBDNjEzLjI5NSwyMTQuMDAwIDYxNC4xNTcsMjE0Ljk0NiA2MTUuMDc4LDIxNy43MzdDNjE1Ljc1NiwyMTkuNzkyIDYxNy4zNjIsMjIzLjcyOSA2MTguNjQ2LDIyNi40ODdDNjE5LjkzMCwyMjkuMjQ0IDYyMC45ODUsMjMyLjI4NyA2MjAuOTkwLDIzMy4yNTBDNjIxLjAwNCwyMzUuNzAyIDYxNy4yOTIsMjM1LjQ5NSA2MTYuNTAwLDIzMy4wMDBDNjE2LjAwOCwyMzEuNDUxIDYxNC45ODcsMjMxLjAwMCA2MTEuOTY4LDIzMS4wMDBDNjA5LjA5NCwyMzEuMDAwIDYwNy43ODksMjMxLjUyNSA2MDcuMDAwLDIzMy4wMDBDNjA2LjQxMSwyMzQuMTAwIDYwNS4wNjcsMjM1LjAwMCA2MDQuMDEzLDIzNS4wMDBDNjAyLjIwNSwyMzUuMDAwIDYwMi4xNzUsMjM0Ljc1NyA2MDMuNDkwLDIzMC43NTBaTTYxNC4wMDAsMjI1LjkzNEM2MTQuMDAwLDIyNC43OTggNjEzLjQ5NCwyMjIuOTIzIDYxMi44NzUsMjIxLjc2NkM2MTEuNzUyLDIxOS42NjcgNjExLjc0OCwyMTkuNjY4IDYxMC40MTAsMjIyLjA4MkM2MDguMjY3LDIyNS45NTEgNjA4LjY0NCwyMjguMDAwIDYxMS41MDAsMjI4LjAwMEM2MTMuMzYwLDIyOC4wMDAgNjE0LjAwMCwyMjcuNDcxIDYxNC4wMDAsMjI1LjkzNFpNMzM1LjIzOSwxNjMuMjUwTDMzNS41MDAsMTIyLjUwMCAzNjkuNTAwLDEyMi41MDBMNDAzLjUwMCwxMjIuNTAwIDQwOS41MDAsMTI1LjMwN0M0MjEuNjUwLDEzMC45OTAgNDI1LjMyNSwxMzYuOTM2IDQyNS4zODAsMTUxLjAwMEM0MjUuNDIzLDE2MS44OTYgNDI0LjE0MywxNjUuNTE4IDQxOC4yMTcsMTcxLjI2MUM0MTYuMTczLDE3My4yNDMgNDEyLjAyNSwxNzUuODkxIDQwOS4wMDAsMTc3LjE0NkM0MDMuOTA3LDE3OS4yNjAgNDAxLjc0MiwxNzkuNDU2IDM3OS43NTAsMTc5Ljc5NEwzNTYuMDAwLDE4MC4xNTkgMzU2LjAwMCwxOTIuMDc5TDM1Ni4wMDAsMjA0LjAwMCAzNDUuNDg5LDIwNC4wMDBMMzM0Ljk3OCwyMDQuMDAwIDMzNS4yMzksMTYzLjI1MFpNMzk2LjE5NywxNjMuMDkzQzQwMS44NTIsMTYxLjc4MCA0MDQuOTMwLDE1Ny42MjkgNDA0Ljk2OCwxNTEuMjY2QzQwNC45OTUsMTQ2Ljg3MiA0MDQuNTMyLDE0NS41MDcgNDAyLjA4NCwxNDIuNzY2TDM5OS4xNjgsMTM5LjUwMCAzNzcuNTg0LDEzOS4xOTVMMzU2LjAwMCwxMzguODkwIDM1Ni4wMDAsMTUwLjc3OEMzNTYuMDAwLDE1Ny4zMTcgMzU2LjMwMCwxNjIuOTY3IDM1Ni42NjcsMTYzLjMzM0MzNTcuNjQzLDE2NC4zMDkgMzkxLjg1NywxNjQuMTAyIDM5Ni4xOTcsMTYzLjA5M1pNNDM4LjAwMCwxNjIuOTY1TDQzOC4wMDAsMTIxLjkzMCA0NDguMjUwLDEyMi4yMTVMNDU4LjUwMCwxMjIuNTAwIDQ1OC43NjQsMTU1LjI1MEw0NTkuMDI3LDE4OC4wMDAgNDg2LjAxNCwxODguMDAwTDUxMy4wMDAsMTg4LjAwMCA1MTMuMDAwLDE5Ni4wMDBMNTEzLjAwMCwyMDQuMDAwIDQ3NS41MDAsMjA0LjAwMEw0MzguMDAwLDIwNC4wMDAgNDM4LjAwMCwxNjIuOTY1Wk01MjUuMDAwLDE2My4wMDBMNTI1LjAwMCwxMjIuMDAwIDUzOC45NjUsMTIyLjAwMEM1NTEuNzE3LDEyMi4wMDAgNTUzLjAxOSwxMjIuMTY3IDU1My45NTgsMTIzLjkyMkM1NTQuNTI0LDEyNC45NzkgNTU1LjU1MiwxMjYuNDQyIDU1Ni4yNDMsMTI3LjE3M0M1NTcuMzg2LDEyOC4zODIgNTY0LjQyMywxMzcuMDg2IDU2Ni4yMTAsMTM5LjUwMEM1NjYuODc3LDE0MC40MDAgNTc4LjM2MiwxNTQuNTE2IDU4MS4xNDUsMTU3Ljg1NEM1ODEuNzY2LDE1OC41OTkgNTg0LjQ2MSwxNjEuOTc0IDU4Ny4xMzQsMTY1LjM1NEM1OTEuOTcwLDE3MS40NjkgNTk1LjQ1OCwxNzUuNzA2IDU5OS43NTAsMTgwLjY4M0w2MDIuMDAwLDE4My4yOTIgNjAyLjAwMCwxNTIuNjEwTDYwMi4wMDAsMTIxLjkyOCA2MTEuNzUwLDEyMi4yMTRMNjIxLjUwMCwxMjIuNTAwIDYyMS43NjEsMTYzLjI1MEw2MjIuMDIyLDIwNC4wMDAgNjA3LjY0NCwyMDQuMDAwTDU5My4yNjUsMjA0LjAwMCA1ODYuMzgyLDE5NS4yOTJDNTgyLjU5NywxOTAuNTAzIDU3Ny45MjUsMTg0LjY3MyA1NzYuMDAwLDE4Mi4zMzZDNTc0LjA3NSwxODAuMDAwIDU3MS41MDIsMTc2LjgzMCA1NzAuMjgzLDE3NS4yOTRDNTY5LjA2MywxNzMuNzU3IDU2NC44ODIsMTY4LjQ4NyA1NjAuOTkwLDE2My41ODNDNTU3LjA5OCwxNTguNjc4IDU1Mi41NjcsMTUzLjA1MyA1NTAuOTIyLDE1MS4wODNDNTQ5LjI3NywxNDkuMTEyIDU0Ny40NzgsMTQ2LjkzOCA1NDYuOTI2LDE0Ni4yNTBDNTQ2LjM3MywxNDUuNTYyIDU0NS41MjksMTQ1LjAwMCA1NDUuMDQ5LDE0NS4wMDBDNTQ0LjU2MSwxNDUuMDAwIDU0NC40MjYsMTU3Ljk2MyA1NDQuNzQyLDE3NC41MDBMNTQ1LjMwNywyMDQuMDAwIDUzNS4xNTMsMjA0LjAwMEw1MjUuMDAwLDIwNC4wMDAgNTI1LjAwMCwxNjMuMDAwWiIvPjwvc3ZnPgo=" alt="PLN Confecções Ltda"></span><div class="brand-copy"><div class="eyebrow">Espaço de trabalho</div><h1>Acervo e catálogos</h1></div></div><a class="link panel-link" id="panel" href="https://pln-referencias-ze.josemenezes.chatgpt.site" target="_blank" rel="noopener noreferrer" aria-label="Abrir painel completo">Abrir painel<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M7 17 17 7M7 7h10v10"/></svg></a></header>
<section class="stats" aria-label="Resumo da biblioteca"><div class="stat"><b id="count-products">—</b><span>Referências</span></div><div class="stat"><b id="count-photos">—</b><span>Fotos</span></div><div class="stat"><b id="count-catalogs">—</b><span>Catálogos</span></div></section>
<div class="section-head"><nav aria-label="Biblioteca"><button id="refs-tab" aria-pressed="true" aria-controls="results">Referências</button><button id="catalogs-tab" aria-pressed="false" aria-controls="results">Catálogos</button></nav><span class="section-caption">Sua biblioteca PLN</span></div>
<form id="search-form" role="search"><label class="search-field"><span class="sr-only" id="search-label">Buscar referências por código, nome ou tecido</span><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 4.2 4.2"/></svg><input id="query" placeholder="Código, nome ou tecido…" autocomplete="off"></label><button class="primary" id="search-button" type="submit" disabled>Buscar</button></form>
<p id="notice" role="status">Conectando à biblioteca…</p><section id="results" class="grid" aria-label="Resultados"></section><div id="pager" class="pager" hidden><button id="prev">Anterior</button><span id="page-label"></span><button id="next">Próxima</button></div>
<footer class="footer"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/></svg><span>Importe fotos, edite peças e prepare seus catálogos para impressão no painel completo.</span></footer></main>
<dialog id="detail" aria-labelledby="detail-title"><h2 id="detail-title"></h2><dl id="detail-fields"></dl><button id="close-detail">Fechar</button></dialog>
<script>
(() => {
  let seq=1, ready=false, tab='refs', page=1, lastSearch='', total=0, parentOrigin='*';
  const pending=new Map();
  const $=id=>document.getElementById(id);
  const send=(method,params={})=>new Promise((resolve,reject)=>{
    const id=seq++;
    const timer=setTimeout(()=>{pending.delete(id);reject(new Error('A conexão demorou. Tente novamente ou abra o painel completo.'));},20000);
    pending.set(id,{resolve,reject,timer});
    window.parent.postMessage({jsonrpc:'2.0',id,method,params},parentOrigin);
  });
  const notify=(method,params={})=>window.parent.postMessage({jsonrpc:'2.0',method,params},parentOrigin);
  const notice=(text,error=false)=>{$('notice').textContent=text;$('notice').className=error?'error':'';};
  const content=result=>{
    if(result.isError)throw new Error(result.content?.find(c=>c.type==='text')?.text||'Não foi possível consultar.');
    if(result.structuredContent)return result.structuredContent;
    const raw=result.content?.find(c=>c.type==='text')?.text;
    return raw?JSON.parse(raw):{};
  };
  const call=async(name,args={})=>content(await send('tools/call',{name,arguments:args}));
  function host(context={}){
    document.documentElement.style.colorScheme='light';
    for(const [key,value]of Object.entries(context.styles?.variables||{}))if(key.startsWith('--')&&typeof value==='string')document.documentElement.style.setProperty(key,value);
    const inset=context.safeAreaInsets;
    if(inset)for(const side of ['top','right','bottom','left'])$('root').style['padding'+side[0].toUpperCase()+side.slice(1)]=(Math.max(0,Number(inset[side])||0)+16)+'px';
  }
  window.addEventListener('message',event=>{
    if(event.source!==window.parent)return;
    const msg=event.data;if(!msg||msg.jsonrpc!=='2.0')return;
    if(parentOrigin==='*'&&event.origin&&event.origin!=='null')parentOrigin=event.origin;
    if(parentOrigin!=='*'&&event.origin!==parentOrigin)return;
    if(msg.id!==undefined&&pending.has(msg.id)){
      const p=pending.get(msg.id);clearTimeout(p.timer);pending.delete(msg.id);
      if(msg.error)p.reject(new Error(msg.error.message||'Erro na conexão'));else p.resolve(msg.result);
    }else if(msg.method==='ui/notifications/host-context-changed')host(msg.params);
    else if(msg.method==='ui/notifications/tool-result'){
      try{const d=content(msg.params);if(d.stats)renderStats(d.stats);}catch(e){notice(e.message,true);}
    }else if(msg.method==='ui/resource-teardown'||msg.method==='ping')window.parent.postMessage({jsonrpc:'2.0',id:msg.id,result:{}},parentOrigin);
  });
  function renderStats(s){for(const key of ['products','photos','catalogs'])$('count-'+key).textContent=String(s[key]??0);}
  function element(tag,text,className){const e=document.createElement(tag);if(text!=null)e.textContent=String(text);if(className)e.className=className;return e;}
  function empty(title,message){const wrap=element('div',null,'empty');wrap.append(element('b',title),element('p',message,'muted'));$('results').append(wrap);}
  async function details(ref){try{
    const d=await call('consultar_referencia',{referencia:ref});const p=d.product;
    $('detail-title').textContent=p.reference+(p.name?' · '+p.name:'');$('detail-fields').replaceChildren();
    for(const [label,value]of [['Categoria',p.category],['Tecido',p.fabric],['Cores',p.colors],['Tamanhos',p.sizes],['Coleção',p.collection],['Fotos',p.photoCount],['Observações',p.notes]])if(value!==''&&value!=null)$('detail-fields').append(element('dt',label),element('dd',value));
    $('detail').showModal();
  }catch(e){notice(e.message,true);}}
  async function load(){if(!ready)return;notice('Buscando…');$('search-button').disabled=true;$('pager').hidden=true;
    try{
      $('results').replaceChildren();
      if(tab==='refs'){
        const d=await call('buscar_referencias',{busca:lastSearch,pagina:page,por_pagina:24});total=d.total;
        for(const p of d.products){const card=element('article',null,'card');card.append(element('div',p.reference,'ref'),element('p',p.name||'Descrição ainda não informada'));
          const tags=element('div',null,'tags');if(p.category)tags.append(element('span',p.category,'tag'));if(p.fabric)tags.append(element('span',p.fabric,'tag'));if(tags.childNodes.length)card.append(tags);
          card.append(element('p',p.photoCount+' foto'+(p.photoCount===1?'':'s'),'muted'));const button=element('button','Ver detalhes');button.addEventListener('click',()=>details(p.reference));card.append(button);$('results').append(card);}
        if(!d.products.length)empty(lastSearch?'Nenhuma referência encontrada':'Sua biblioteca começa aqui',lastSearch?'Revise o código ou tente outro termo.':'Abra o painel para cadastrar a primeira peça ou importar suas fotos.');
        notice(total+' referência'+(total===1?'':'s')+' encontrada'+(total===1?'':'s'));
        $('pager').hidden=total<=24;$('prev').disabled=page<=1;$('next').disabled=page*24>=total;$('page-label').textContent='Página '+page+' de '+Math.max(1,Math.ceil(total/24));
      }else{
        const d=await call('listar_catalogos');const arr=d.catalogs.filter(c=>!lastSearch||[c.name,c.client].some(s=>(s||'').toLocaleLowerCase('pt-BR').includes(lastSearch.toLocaleLowerCase('pt-BR'))));
        for(const c of arr){const card=element('article',null,'card');card.append(element('h2',c.name),element('p',c.client||'Sem cliente informado','muted'),element('span',c.itemCount+' peças','tag'));const b=element('button','Ver referências');b.addEventListener('click',async()=>{try{const res=await call('consultar_catalogo',{catalogo_id:c.id});$('detail-title').textContent=c.name;$('detail-fields').replaceChildren();for(const p of res.catalog.items)$('detail-fields').append(element('dt',p.reference),element('dd',p.name||p.fabric||'Sem descrição'));$('detail').showModal();}catch(e){notice(e.message,true);}});card.append(b);$('results').append(card);}
        if(!arr.length)empty('Nenhum catálogo encontrado','Crie uma seleção por cliente no painel ou peça ao assistente para montar um catálogo.');notice(arr.length+' catálogo'+(arr.length===1?'':'s'));
      }
    }catch(e){notice(e.message,true);}finally{$('search-button').disabled=false;}
  }
  $('search-form').addEventListener('submit',e=>{e.preventDefault();lastSearch=$('query').value.trim();page=1;load();});
  $('refs-tab').onclick=()=>{tab='refs';page=1;$('query').placeholder='Código, nome ou tecido…';$('search-label').textContent='Buscar referências por código, nome ou tecido';$('refs-tab').setAttribute('aria-pressed','true');$('catalogs-tab').setAttribute('aria-pressed','false');load();};
  $('catalogs-tab').onclick=()=>{tab='catalogs';page=1;$('query').placeholder='Nome do catálogo ou cliente…';$('search-label').textContent='Buscar catálogos por nome ou cliente';$('refs-tab').setAttribute('aria-pressed','false');$('catalogs-tab').setAttribute('aria-pressed','true');load();};
  $('prev').onclick=()=>{page--;load();};$('next').onclick=()=>{page++;load();};$('close-detail').onclick=()=>$('detail').close();
  $('panel').addEventListener('click',e=>{if(ready){e.preventDefault();send('ui/open-link',{url:$('panel').href}).catch(err=>notice(err.message,true));}});
  new ResizeObserver(()=>{if(ready)notify('ui/notifications/size-changed',{width:document.documentElement.clientWidth,height:document.body.scrollHeight});}).observe(document.body);
  if(window.parent===window){notice('Abra esta visualização pelo plugin ou use o painel completo.');return;}
  send('ui/initialize',{protocolVersion:'2026-01-26',appInfo:{name:'PLN Referências',version:'1.1.0'},appCapabilities:{availableDisplayModes:['inline','fullscreen']}}).then(async init=>{host(init.hostContext);ready=true;notify('ui/notifications/initialized');$('search-button').disabled=false;try{renderStats(await call('resumo_biblioteca'));}catch(e){notice(e.message,true);}await load();}).catch(e=>notice(e.message,true));
})();
</script></body></html>`;
