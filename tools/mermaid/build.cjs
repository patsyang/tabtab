// 仅更新内置组件时执行。扩展运行时无需 Node 或网络。
const path = require('node:path');
const fs = require('node:fs');
const esbuild = require('esbuild');
const vendor = path.resolve(__dirname, '../../extension/vendor');
const keep = /^(flowDiagram|sequenceDiagram|classDiagram|stateDiagram|erDiagram|pieDiagram)-/;

async function build() {
  const bundle = await esbuild.build({
    stdin: { contents: "import api from 'mermaid'; globalThis.mermaid=api;", resolveDir: __dirname },
    bundle: true, minify: true, legalComments: 'inline', write: false,
    plugins: [{
      name: 'tabtab-diagrams',
      setup(build) {
        build.onResolve({filter: /\.mjs$/}, args => {
          if (args.kind !== 'dynamic-import') return;
          const file = path.basename(args.path);
          const diagram = path.basename(args.importer) === 'mermaid.core.mjs';
          if ((diagram && !keep.test(file)) || /^(elk|cose|grid|swimlanes)-/.test(file))
            return { path: args.path, namespace: 'omitted' };
        });
        build.onLoad({filter: /.*/, namespace: 'omitted'}, () => ({
          contents: "throw Error('MERMAID_UNSUPPORTED')"
        }));
      }
    }]
  });
  const bytes = bundle.outputFiles[0].contents;
  if (bytes.length > 2300000) throw Error('超出精简版体积限制，请检查上游模块变化');
  fs.writeFileSync(path.join(vendor, 'mermaid.min.js'), bytes);
  fs.copyFileSync(path.join(__dirname, 'node_modules/mermaid/LICENSE'), path.join(vendor, 'mermaid.LICENSE'));
}
build();
