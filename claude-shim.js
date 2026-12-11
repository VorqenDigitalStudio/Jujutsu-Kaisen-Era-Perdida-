
(function () {
  if (window.claude && window.claude.use) return;

  'use strict';

  var uid = null;

  try {
    uid = localStorage.getItem('jjk_uid');
  } catch (e) {}

  if (!uid) {
    uid = window.crypto && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : String(Math.random()).slice(2) + Date.now();

    try {
      localStorage.setItem('jjk_uid', uid);
    } catch (e) {}
  }

  // Comunicação com as APIs
  function call(endpoint, body) {
    return fetch('/api/' + endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    }).then(function (response) {
      return response.json()
        .catch(function () {
          return {};
        })
        .then(function (data) {
          if (!response.ok) {
            throw new Error(
              data.error || 'Erro HTTP ' + response.status
            );
          }

          return data;
        });
    });
  }

  // Sistema de atualização
  var pollers = new Set();

  function bump() {
    pollers.forEach(function (poller) {
      poller();
    });
  }

  function snap(id, data) {
    return {
      id: id,
      exists: data !== null && data !== undefined,
      data: function () {
        return data == null ? undefined : data;
      },
      metadata: {
        fromCache: false
      }
    };
  }

  function watch(fetcher, build, callback, errorCallback) {
    var last = null;
    var dead = false;
    var busy = false;
    var interval = null;

    function tick() {
      if (dead || busy || document.hidden) return;

      busy = true;

      fetcher()
        .then(function (result) {
          var serialized = JSON.stringify(result);

          if (serialized !== last) {
            last = serialized;
            callback(build(result));
          }
        })
        .catch(function (error) {
          if (typeof errorCallback === 'function') {
            errorCallback(error);
          }
        })
        .finally(function () {
          busy = false;
        });
    }

    pollers.add(tick);

    tick();

    interval = setInterval(tick, 3000);

    function visibilityHandler() {
      if (!document.hidden) tick();
    }

    document.addEventListener('visibilitychange', visibilityHandler);

    return function unsubscribe() {
      dead = true;

      if (interval) {
        clearInterval(interval);
      }

      pollers.delete(tick);

      document.removeEventListener(
        'visibilitychange',
        visibilityHandler
      );
    };
  }

  function split(path) {
    var index = String(path).indexOf('/');

    if (index === -1) {
      throw new Error('Caminho inválido: ' + path);
    }

    return [
      path.slice(0, index),
      path.slice(index + 1)
    ];
  }

  // Banco de dados
  var db = {
    doc: function (path) {
      var parts = split(path);
      var collection = parts[0];
      var id = parts[1];

      function write(operation, extra) {
        return call('db', Object.assign({
          op: operation,
          c: collection,
          id: id
        }, extra || {}));
      }

      return {
        get: function () {
          return write('get').then(function (result) {
            return snap(id, result.data);
          });
        },

        set: function (data) {
          return write('set', {
            data: data
          }).then(function (result) {
            bump();
            return result;
          });
        },

        update: function (data) {
          return write('update', {
            data: data
          }).then(function (result) {
            bump();
            return result;
          });
        },

        delete: function () {
          return write('delete').then(function (result) {
            bump();
            return result;
          });
        },

        acquire: function (options) {
          options = options || {};

          return write('acquire', {
            holder: options.holder,
            ttlMs: options.ttlMs
          });
        },

        onSnapshot: function (callback, errorCallback) {
          return watch(
            function () {
              return write('get');
            },
            function (result) {
              return snap(id, result.data);
            },
            callback,
            errorCallback
          );
        }
      };
    },

    collection: function (collection) {
      return {
        onSnapshot: function (callback, errorCallback) {
          return watch(
            function () {
              return call('db', {
                op: 'list',
                c: collection
              });
            },
            function (result) {
              var docs = result.docs || {};
              var ids = Object.keys(docs);

              return {
                docs: ids.map(function (id) {
                  return snap(id, docs[id]);
                }),
                size: ids.length,
                metadata: {
                  fromCache: false
                }
              };
            },
            callback,
            errorCallback
          );
        }
      };
    }
  };

  // Usuário
  var user = {
    id: function () {
      return Promise.resolve(uid);
    },

    isOwner: function () {
      return Promise.resolve(false);
    },

    canEdit: function () {
      return Promise.resolve(true);
    }
  };

  // Inteligência artificial
  function sample(input, options) {
    options = options || {};

    return call('ai', {
      input: input,
      tier: options.modelTier
    }).then(function (result) {
      return {
        text: result.text,
        truncated: false
      };
    });
  }

  sample.json = function (input, options) {
    options = options || {};

    return call('ai', {
      input: input,
      tier: options.modelTier,
      json: true
    }).then(function (result) {
      if (!result.json || typeof result.json !== 'object') {
        throw new Error('A IA retornou dados inválidos.');
      }

      return result.json;
    });
  };

  // Compatibilidade com o runtime original
  window.claude = {
    use: function (name) {
      if (name === 'db') return Promise.resolve(db);
      if (name === 'user') return Promise.resolve(user);
      if (name === 'sample') return Promise.resolve(sample);

      return Promise.resolve(null);
    }
  };

})();
