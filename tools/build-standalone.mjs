import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';

const names = ['view-frame', 'model', 'digital-twin', 'splat-renderer', 'hardware', 'pose', 'head-data', 'face', 'mqtt', 'sensor-ui', 'browser-bridge', 'renderer', 'app'];
const read = name => readFile(new URL('../web/' + name, import.meta.url), 'utf8').then(text=>text.replace(/\r\n?/g,'\n'));
const modules = [];
for (const name of names) {
  const entries = [];
  const source = (await read(name + '.mjs'))
    .replace(/^import \{([^}]+)\} from '\.\/([\w-]+)\.mjs';$/gm, (_, bindings, dependency) =>
      `const {${bindings}} = ${dependency.replaceAll('-', '_')}Module;`
    )
    .replace(/^export (async function|const|function|class) (\w+)/gm, (_, type, binding) => {
      entries.push(binding);
      return `${type} ${binding}`;
    });
  modules.push(`const ${name.replaceAll('-', '_')}Module = (() => {\n${source}\nreturn { ${entries.join(', ')} };\n})();`);
}
const css = await read('style.css');
const html = (await read('index.html'))
  .replace('href="../demo.html"','href="./demo.html"')
  .replace('data-assets="../assets/','data-assets="./assets/')
  .replace('<link rel="stylesheet" href="./style.css">', () => `<style>\n${css}\n</style>`)
  .replace('<script type="module" src="./app.mjs"></script>', () => `<script type="module">\n${modules.join('\n')}\n</script>`);
const output = new URL('../index.html', import.meta.url);
await mkdir(new URL('.', output), { recursive: true });
await writeFile(output, html);
await cp(new URL('../web/assets/',import.meta.url),new URL('../assets/',import.meta.url),{recursive:true});
console.log(output.pathname);
