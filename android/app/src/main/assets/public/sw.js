/**
 * Copyright 2018 Google Inc. All Rights Reserved.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *     http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// If the loader is already loaded, just stop.
if (!self.define) {
  let registry = {};

  // Used for `eval` and `importScripts` where we can't get script URL by other means.
  // In both cases, it's safe to use a global var because those functions are synchronous.
  let nextDefineUri;

  const singleRequire = (uri, parentUri) => {
    uri = new URL(uri + ".js", parentUri).href;
    return registry[uri] || (
      
        new Promise(resolve => {
          if ("document" in self) {
            const script = document.createElement("script");
            script.src = uri;
            script.onload = resolve;
            document.head.appendChild(script);
          } else {
            nextDefineUri = uri;
            importScripts(uri);
            resolve();
          }
        })
      
      .then(() => {
        let promise = registry[uri];
        if (!promise) {
          throw new Error(`Module ${uri} didn’t register its module`);
        }
        return promise;
      })
    );
  };

  self.define = (depsNames, factory) => {
    const uri = nextDefineUri || ("document" in self ? document.currentScript.src : "") || location.href;
    if (registry[uri]) {
      // Module is already loading or loaded.
      return;
    }
    let exports = {};
    const require = depUri => singleRequire(depUri, uri);
    const specialDeps = {
      module: { uri },
      exports,
      require
    };
    registry[uri] = Promise.all(depsNames.map(
      depName => specialDeps[depName] || require(depName)
    )).then(deps => {
      factory(...deps);
      return exports;
    });
  };
}
define(['./workbox-5d155c7a'], (function (workbox) { 'use strict';

  self.skipWaiting();
  workbox.clientsClaim();
  /**
   * The precacheAndRoute() method efficiently caches and responds to
   * requests for URLs in the manifest.
   * See https://goo.gl/S9QRab
   */
  workbox.precacheAndRoute([{
    "url": "pwa-maskable-512x512.png",
    "revision": "68e4c1091c844d06cfb5b05e2ddaa6fb"
  }, {
    "url": "pwa-512x512.png",
    "revision": "7e4b4d4ccc63217adaf65d80ea9172ff"
  }, {
    "url": "pwa-192x192.png",
    "revision": "424054aa9b53dd3ee2a7cfdf35e01d76"
  }, {
    "url": "index.html",
    "revision": "b3a661d641610480eba3339502ed48c9"
  }, {
    "url": "icon.svg",
    "revision": "f355cead65551b8eb68a715efd7a62a3"
  }, {
    "url": "apple-touch-icon.png",
    "revision": "88db4ec64e1fc34485ceae8c886b22d5"
  }, {
    "url": "assets/workbox-window.prod.es5-Bd17z0YL.js",
    "revision": null
  }, {
    "url": "assets/virtual_pwa-register-uMAsZr7T.js",
    "revision": null
  }, {
    "url": "assets/index-T80pJMQ8.js",
    "revision": null
  }, {
    "url": "assets/index-DKnuuU1N.css",
    "revision": null
  }, {
    "url": "apple-touch-icon.png",
    "revision": "88db4ec64e1fc34485ceae8c886b22d5"
  }, {
    "url": "icon.svg",
    "revision": "f355cead65551b8eb68a715efd7a62a3"
  }, {
    "url": "pwa-192x192.png",
    "revision": "424054aa9b53dd3ee2a7cfdf35e01d76"
  }, {
    "url": "pwa-512x512.png",
    "revision": "7e4b4d4ccc63217adaf65d80ea9172ff"
  }, {
    "url": "pwa-maskable-512x512.png",
    "revision": "68e4c1091c844d06cfb5b05e2ddaa6fb"
  }, {
    "url": "manifest.webmanifest",
    "revision": "8b8e85d9d6b0dabb22a9a5fad70e2590"
  }], {});
  workbox.cleanupOutdatedCaches();
  workbox.registerRoute(new workbox.NavigationRoute(workbox.createHandlerBoundToURL("/index.html"), {
    denylist: [/^\/api\//, /^\/ws\//]
  }));
  workbox.registerRoute(/^https:\/\/fonts\.googleapis\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "google-fonts-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 10,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');
  workbox.registerRoute(/^https:\/\/fonts\.gstatic\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "gstatic-fonts-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 10,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');
  workbox.registerRoute(/\/api\/v1\/customer\/menu\/.*/i, new workbox.NetworkFirst({
    "cacheName": "customer-qr-menu-cache",
    "networkTimeoutSeconds": 4,
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 30,
      maxAgeSeconds: 86400
    }), new workbox.CacheableResponsePlugin({
      statuses: [200]
    })]
  }), 'GET');

}));
