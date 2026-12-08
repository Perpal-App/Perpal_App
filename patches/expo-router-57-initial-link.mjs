import { readFileSync, writeFileSync } from 'node:fs';

const router = new URL('../node_modules/expo-router/', import.meta.url);
const { version } = JSON.parse(readFileSync(new URL('package.json', router), 'utf8'));

// Expo #49378. Remove this when upgrading to an SDK with #49616.
if (version.startsWith('57.')) {
  const file = new URL('build/fork/useLinking.native.js', router);
  const source = readFileSync(file, 'utf8');
  const marker = '// Wait for the router to commit before reporting an async initial link.';
  if (source.includes('onUnhandledLinking') && !source.includes(marker)) {
    const start = '    const getInitialState = (0, react_1.useCallback)(() => {';
    const report = '                            onUnhandledLinking((0, extractPathFromURL_1.extractExpoPathFromURL)(prefixes, url));';
    if (source.split(start).length !== 2 || source.split(report).length !== 2) {
      throw new Error(`Review the Expo Router cold-start patch for ${version}.`);
    }
    const patched = source.replace(start, `    ${marker}
    const committed = (0, react_1.useRef)(false);
    const pendingInitialPath = (0, react_1.useRef)(undefined);
    (0, react_1.useEffect)(() => {
        committed.current = true;
        const path = pendingInitialPath.current;
        pendingInitialPath.current = undefined;
        if (path !== undefined && ref.current?.getCurrentRoute()?.path !== path) {
            onUnhandledLinking(path);
        }
        return () => {
            committed.current = false;
            pendingInitialPath.current = undefined;
        };
    }, [onUnhandledLinking, ref]);
${start}`).replace(report, `                            const path = (0, extractPathFromURL_1.extractExpoPathFromURL)(prefixes, url);
                            if (path !== undefined) {
                                if (!committed.current) {
                                    pendingInitialPath.current = path;
                                }
                                else if (ref.current?.getCurrentRoute()?.path !== path) {
                                    onUnhandledLinking(path);
                                }
                            }`);
    // The initial navigation state and the live URL listener stay with Expo Router.
    writeFileSync(file, patched);
  }
}
