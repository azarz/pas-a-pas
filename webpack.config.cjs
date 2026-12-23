const path = require('node:path');

module.exports = {
  mode: process.env.NODE_ENV === 'development' ? 'development' : 'production',
  entry: './src/index.js',
  target: ['web', 'es2020'],
  devtool: 'source-map',
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: 'game.bundle.js',
    publicPath: '/dist/',
    clean: true,
    globalObject: 'window'
  },
  module: {
    rules: [
      {
        test: /\.css$/i,
        use: ['style-loader', 'css-loader']
      }
    ]
  },
  resolve: {
    extensions: ['.js', '.mjs', '.cjs']
  },
  devServer: {
    host: '127.0.0.1',
    static: {
      directory: __dirname,
      watch: true
    },
    devMiddleware: {
      publicPath: '/dist/'
    },
    hot: true,
    liveReload: true,
    compress: true,
    open: true,
    client: {
      overlay: {
        errors: true,
        warnings: false
      }
    },
    watchFiles: ['index.html'],
    setupMiddlewares(middlewares) {
      if (process.env.PAS_TEST_TILES === '1') {
        middlewares.unshift({
          name: 'pas-a-pas-test-tiles',
          path: '/_tiles',
          middleware: require('./tests/browser/tiles-middleware.cjs')
        });
      }
      return middlewares;
    }
  },
  performance: {
    hints: false
  },
  stats: 'errors-warnings'
};
