// Three addons are ESM and intentionally do not inherit the editor's .babelrc.
// Keep their test transform explicit while the production build uses webpack.
const babel = require('@babel/core');

module.exports = {
    process (source, filename) {
        return babel.transformSync(source, {
            filename,
            babelrc: false,
            configFile: false,
            presets: [['@babel/preset-env', {targets: {node: 'current'}, modules: 'commonjs'}]],
            sourceMaps: 'inline'
        });
    }
};
