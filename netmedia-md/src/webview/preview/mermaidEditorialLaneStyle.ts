// Lane diagram colours (DESIGN.md tokens, light and dark) as CSS appended to the exported SVG.
// Selectors are specific enough to beat Mermaid's own node, cluster and edge rules, which are scoped by the same id.
// Exports: laneCss()

export function laneCss(scope: string, dark: boolean): string {
  const ink = dark ? '#f2f2f3' : '#333333';
  const muted = dark ? '#a6abb3' : '#666666'; // ink-3 / ink-d-3
  const line = dark ? '#858b94' : '#8a8a8a'; // ink-4 / line-d-strong: optional steps and their lines
  const panel = dark ? '#25282d' : '#f4f1e8'; // --panel / --panel-hi
  const edge = dark ? '#3c424b' : '#d9d9d9';
  const step = dark ? '#25282d' : '#ffffff';
  const open = dark ? '#1d1f23' : '#fcfaf7'; // bg-soft: optional steps look empty
  const accent = dark ? '#ff747c' : '#db363f';
  const rgb = dark ? '255,116,124' : '219,54,63';
  const q = scope;
  return `
${q} .cluster rect.lane-panel{fill:${panel};stroke:${edge};stroke-width:1}
${q} .cluster text.lane-name{fill:${ink};font-size:15px;font-weight:700}
${q} .node.lane-step circle.lane-ring{fill:${step};stroke:${ink};stroke-width:2}
${q} .node.lane-step.lane-optional circle.lane-ring{fill:${open};stroke:${line};stroke-width:1.5;stroke-dasharray:3 3}
${q} .node.lane-step.lane-hot circle.lane-ring{fill:rgba(${rgb},.1);stroke:${accent};stroke-width:2.25}
${q} .node.lane-step text.lane-num,${q} .node.lane-step text.lane-num tspan{fill:${ink};font-size:14px;font-weight:700}
${q} .node.lane-step.lane-optional text.lane-num,${q} .node.lane-step.lane-optional text.lane-num tspan{fill:${muted}}
${q} .node.lane-step text.lane-title,${q} .node.lane-step text.lane-title tspan{fill:${ink};font-size:14px;font-weight:700}
${q} .node.lane-step text.lane-sub,${q} .node.lane-step text.lane-sub tspan{fill:${muted};font-size:13px;font-weight:400}
${q} .edgePaths path.lane-edge{fill:none;stroke:${ink};stroke-width:2;stroke-linecap:round}
${q} .edgePaths path.lane-edge.lane-dashed{stroke:${line};stroke-width:1.5;stroke-dasharray:4 4}
${q} .edgePaths path.lane-edge.lane-hot,${q} .edgePaths path.lane-arrow.lane-hot{stroke:${accent}}
${q} .edgePaths path.lane-arrow{fill:none;stroke:${ink};stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
`;
}
