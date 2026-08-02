// WCAG relative luminance + contrast ratio.
const lin = c => { c/=255; return c <= 0.03928 ? c/12.92 : Math.pow((c+0.055)/1.055, 2.4); };
const L = hex => { const [r,g,b]=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
  return 0.2126*lin(r)+0.7152*lin(g)+0.0722*lin(b); };
const ratio = (a,b) => { const [x,y]=[L(a),L(b)].sort((p,q)=>q-p); return (x+0.05)/(y+0.05); };

const checks = [
  ["light --ink1 on lightest bg", "#2B2621", "#FDFBF7", 4.5],
  ["light --ink2 on lightest bg", "#6B6158", "#FDFBF7", 4.5],
  ["light --ink2 on darkest bg",  "#6B6158", "#F7F2EA", 4.5],
  ["night --ink1 on darkest bg",  "#EDEAE5", "#171A21", 4.5],
  ["night --ink2 on darkest bg",  "#A8A29B", "#171A21", 4.5],
  ["night --ink2 on lightest bg", "#A8A29B", "#1C202A", 4.5],
  ["night surface text",          "#EDEAE5", "#212630", 4.5],
  ["tile ink: mint",              "#256B49", "#D8F5E3", 4.5],
  ["tile ink: butter",            "#8A6B12", "#FFF4CC", 4.5],
  ["tile ink: sky",               "#245C86", "#D9ECFB", 4.5],
  ["tile ink: sand",              "#71583A", "#F0E6D8", 4.5],
  ["tile ink: aqua",              "#1F6A6A", "#D5F2F2", 4.5],
  ["tile ink: blush",             "#9B3B52", "#FFE1E6", 4.5],
  ["tile ink: peach",             "#9C5527", "#FFE7D3", 4.5],
  ["tile ink: sage",              "#4C6635", "#E4EEDA", 4.5],
  ["tile ink: lilac",             "#553C8B", "#E9E1FA", 4.5],
  ["tile ink: rose",              "#8C3670", "#FADCEF", 4.5],
];
let bad=0;
for (const [name, fg, bg, min] of checks) {
  const r = ratio(fg,bg);
  const ok = r >= min;
  if (!ok) bad++;
  console.log(`  ${ok?"PASS":"FAIL"}  ${r.toFixed(2)}:1  ${name}`);
}
console.log(bad ? `\n${bad} below AA` : "\nall text meets WCAG AA (4.5:1)");
process.exit(bad?1:0);
