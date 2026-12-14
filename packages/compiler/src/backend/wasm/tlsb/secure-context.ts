/* TlsBuilder part: createSecureContext's option ladders (configSecureContext's
 * order, Node's texts) and the tls.Server constructor's options.
 *
 * Installed on TlsBuilder.prototype by installPart (tls.ts). */
import { A, type X } from "../asm.js";
import { F64, I32 } from "../module.js";
import { OP_CTX_ADD_CA, OP_CTX_SET_CERT, OP_CTX_SET_KEY } from "./abi.js";
import { K_BOOL, K_NUM, K_STR, K_ARR, K_OBJ, K_UNDEF, K_BYTES, K_FUNC } from "./layout.js";
import type { TlsBuilder } from "../tls.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const tlsSecureContextPart = {
  /** A version option's toV: -1 for an invalid value (thrown), 0 for the
   * default, 1 for another valid version. */
  versionFn(which: "minimum" | "maximum"): number {
    const dflt = which === "minimum" ? "TLSv1.2" : "TLSv1.3";
    return this.fn(`toV.${which}`, [this.dynRef], [I32], (f, $) => {
      const D = 0;
      $.if(this.nullish($, $.l(D)), () => $.ret($.i(0)));
      $.if($.eq(this.kind($, $.l(D)), $.i(K_STR)), () => {
        $.if(this.streq($, this.dstr($, $.l(D)), this.lit($, dflt)), () => $.ret($.i(0)));
        for (const v of ["TLSv1", "TLSv1.1", "TLSv1.2", "TLSv1.3"]) {
          $.if(this.streq($, this.dstr($, $.l(D)), this.lit($, v)), () => $.ret($.i(1)));
        }
      });
      this.throwErr($, "%TypeError", this.cat($, $.call(this.deps.formatJ(), $.l(D)), this.lit($, ` is not a valid ${which} TLS protocol version`)), "ERR_TLS_INVALID_PROTOCOL_VERSION");
      $.do($.i(-1));
    });
  },

  /** validateKeyOrCertOption(name, d): a string or an ArrayBufferView. */
  keyOrCert($: A, name: string, d: X, onFail: () => void): void {
    $.if($.not($.either($.eq(this.kind($, d), $.i(K_STR)), $.eq(this.kind($, d), $.i(K_BYTES)))), () => {
      this.argType($, name, "of type string or an instance of Buffer, TypedArray, or DataView", d);
      onFail();
    });
  },

  /** createSecureContext(options) over a checked-dynamic options value:
   * Node's SecureContext constructor and configSecureContext, in order.
   * `pick` is tls.Server's setSecureContext, which passes the falsy
   * members it tests with `if (options.x)` as undefined. An option this
   * tier does not implement is a named fence at the point Node would use
   * it. -> ctx (0 = error pending). */
  ctxFromDynFn(pick: boolean): number {
    return this.fn(`ctxFromDyn${pick ? ".pick" : ""}`, [this.dynRef, I32, this.strRef], [I32], (f, $) => {
      const [OPTS, SERVER, API] = [0, 1, 2];
      const O = f.local(this.ref(this.deps.objT()));
      const V = f.local(this.dynRef);
      const V2 = f.local(this.dynRef);
      const KEYV = f.local(this.dynRef);
      const PASS = f.local(this.dynRef);
      const CTX = f.local(I32);
      const I = f.local(I32);
      const N = f.local(I32);
      const E = f.local(this.dynRef);
      const R = f.local(I32);
      const arr = this.deps.dynArr();
      const PICKED = new Set(["pfx", "key", "passphrase", "cert", "clientCertEngine", "ca", "minVersion", "maxVersion", "secureProtocol", "crl", "ciphers", "dhparam", "sessionIdContext", "sessionTimeout", "ticketKeys", "secureOptions"]);
      const get = (key: string): X => () => {
        $.do($.sel(this.dynRef, $.isNull($.l(O)), $.nul(this.DT), $.call(this.deps.objGet(), $.l(O), this.lit($, key))));
        if (pick && PICKED.has(key)) {
          f.c.localSet(V2);
          $.do(this.truthy($, $.l(V2)));
          f.c.ifResult(this.dynRef);
          $.do($.l(V2));
          f.c.else_();
          f.c.refNull(this.DT);
          f.c.end();
        }
      };
      const fenceKey = (key: string): void => {
        this.fence($, this.cat($, $.l(API), this.lit($, ` option '${key}'`)));
        $.ret($.i(0));
      };
      const fail = (): void => $.ret($.i(0));
      // options ||= kEmptyObject
      $.if($.both($.call(this.deps.truthy(), $.l(OPTS)), $.eq(this.kind($, $.l(OPTS)), $.i(K_OBJ))), () => $.put(O, $.cast(this.deps.objT(), $.get(this.DT, 2, $.l(OPTS)))));
      // new SecureContext(secureProtocol, secureOptions, minVersion, maxVersion)
      $.put(V, get("secureProtocol"));
      $.if(this.truthy($, $.l(V)), () => {
        $.put(E, get("minVersion"));
        $.if($.not(this.nullish($, $.l(E))), () => {
          this.throwErr($, "%TypeError", this.cat($, this.lit($, "TLS protocol version "), $.call(this.deps.formatJ(), $.l(E)), this.lit($, " conflicts with secureProtocol "), $.call(this.deps.formatJ(), $.l(V))), "ERR_TLS_PROTOCOL_VERSION_CONFLICT");
          fail();
        });
        $.put(E, get("maxVersion"));
        $.if($.not(this.nullish($, $.l(E))), () => {
          this.throwErr($, "%TypeError", this.cat($, this.lit($, "TLS protocol version "), $.call(this.deps.formatJ(), $.l(E)), this.lit($, " conflicts with secureProtocol "), $.call(this.deps.formatJ(), $.l(V))), "ERR_TLS_PROTOCOL_VERSION_CONFLICT");
          fail();
        });
        fenceKey("secureProtocol");
      });
      $.put(R, $.call(this.versionFn("minimum"), get("minVersion")));
      $.if($.lt($.l(R), $.i(0)), fail);
      $.put(N, $.l(R));
      $.put(R, $.call(this.versionFn("maximum"), get("maxVersion")));
      $.if($.lt($.l(R), $.i(0)), fail);
      $.if($.l(N), () => fenceKey("minVersion"));
      $.if($.l(R), () => fenceKey("maxVersion"));
      $.put(CTX, $.call(this.ctxNewFn(), $.l(SERVER)));
      // secureOptions (honorCipherOrder's SSL_OP_CIPHER_SERVER_PREFERENCE
      // is the server's own preference order: not observable here)
      $.put(V, get("secureOptions"));
      $.if($.both($.not(this.truthy($, get("honorCipherOrder"))), this.truthy($, $.l(V))), () => {
        $.if($.ne(this.kind($, $.l(V)), $.i(K_NUM)), () => {
          this.argType($, "secureOptions", "of type number", $.l(V));
          fail();
        });
        fenceKey("secureOptions");
      });
      // configSecureContext: validateObject(options, 'options')
      $.if($.both($.call(this.deps.truthy(), $.l(OPTS)), $.ne(this.kind($, $.l(OPTS)), $.i(K_OBJ))), () => {
        this.argType($, "options", "of type object", $.l(OPTS));
        fail();
      });
      // ciphers
      $.put(V, get("ciphers"));
      $.if($.not(this.nullish($, $.l(V))), () => {
        $.if($.ne(this.kind($, $.l(V)), $.i(K_STR)), () => {
          this.argType($, "options.ciphers", "of type string", $.l(V));
          fail();
        });
        fenceKey("ciphers");
      });
      // ca, else addRootCerts
      $.put(V, get("ca"));
      $.if(this.truthy($, $.l(V)), () => {
        $.if($.eq(this.kind($, $.l(V)), $.i(K_ARR)), () => {
          $.put(N, arr.len($, $.l(V)));
          $.for(I, $.i(0), $.l(N), () => {
            $.put(E, arr.get($, $.l(V), $.l(I)));
            this.keyOrCert($, "options.ca", $.l(E), fail);
            $.if($.not($.call(this.ctxPutFn(), $.i(OP_CTX_ADD_CA), $.l(CTX), this.pemBytes($, $.l(E)))), fail);
          });
        }, () => {
          this.keyOrCert($, "options.ca", $.l(V), fail);
          $.if($.not($.call(this.ctxPutFn(), $.i(OP_CTX_ADD_CA), $.l(CTX), this.pemBytes($, $.l(V)))), fail);
        });
      }, () => {
        $.if($.not($.call(this.ctxRootsFn(), $.l(CTX))), fail);
      });
      $.if(this.truthy($, get("allowPartialTrustChain")), () => fenceKey("allowPartialTrustChain"));
      // cert
      $.put(V, get("cert"));
      $.if(this.truthy($, $.l(V)), () => {
        $.if($.eq(this.kind($, $.l(V)), $.i(K_ARR)), () => {
          $.put(N, arr.len($, $.l(V)));
          $.for(I, $.i(0), $.l(N), () => {
            $.put(E, arr.get($, $.l(V), $.l(I)));
            this.keyOrCert($, "options.cert", $.l(E), fail);
            $.if($.gt($.l(I), $.i(0)), () => fenceKey("cert"));
            $.if($.not($.call(this.ctxPutFn(), $.i(OP_CTX_SET_CERT), $.l(CTX), this.pemBytes($, $.l(E)))), fail);
          });
        }, () => {
          this.keyOrCert($, "options.cert", $.l(V), fail);
          $.if($.not($.call(this.ctxPutFn(), $.i(OP_CTX_SET_CERT), $.l(CTX), this.pemBytes($, $.l(V)))), fail);
        });
      });
      // key (then the passphrase)
      $.put(KEYV, get("key"));
      $.put(PASS, get("passphrase"));
      const setKey = (k: X): void => {
        this.keyOrCert($, "options.key", k, fail);
        $.if($.not(this.nullish($, $.l(PASS))), () => {
          $.if($.ne(this.kind($, $.l(PASS)), $.i(K_STR)), () => {
            this.argType($, "options.passphrase", "of type string", $.l(PASS));
            fail();
          });
          fenceKey("passphrase");
        });
        $.if($.not($.call(this.ctxPutFn(), $.i(OP_CTX_SET_KEY), $.l(CTX), this.pemBytes($, k))), fail);
      };
      $.if(this.truthy($, $.l(KEYV)), () => {
        $.if($.eq(this.kind($, $.l(KEYV)), $.i(K_ARR)), () => {
          $.put(N, arr.len($, $.l(KEYV)));
          $.for(I, $.i(0), $.l(N), () => {
            $.put(E, arr.get($, $.l(KEYV), $.l(I)));
            // { pem, passphrase } entries
            $.if($.eq(this.kind($, $.l(E)), $.i(K_OBJ)), () => fenceKey("key"));
            $.if($.gt($.l(I), $.i(0)), () => fenceKey("key"));
            setKey($.l(E));
          });
        }, () => setKey($.l(KEYV)));
      });
      // sigalgs
      $.put(V, get("sigalgs"));
      $.if($.not(this.nullish($, $.l(V))), () => {
        $.if($.ne(this.kind($, $.l(V)), $.i(K_STR)), () => {
          this.argType($, "options.sigalgs", "of type string", $.l(V));
          fail();
        });
        $.if($.eq($.alen(this.dstr($, $.l(V))), $.i(0)), () => {
          this.argValue($, "options.sigalgs", this.lit($, "''"));
          fail();
        });
        fenceKey("sigalgs");
      });
      // privateKeyIdentifier / privateKeyEngine
      $.put(V, get("privateKeyIdentifier"));
      $.put(E, get("privateKeyEngine"));
      $.if($.not(this.nullish($, $.l(V))), () => {
        $.if(this.nullish($, $.l(E)), () => {
          this.argValue($, "options.privateKeyEngine", $.sel(this.strRef, $.isNull($.l(E)), this.lit($, "undefined"), this.inspectDyn($, $.l(E))));
          fail();
        });
        $.if(this.truthy($, $.l(KEYV)), () => {
          this.argValue($, "options.privateKeyIdentifier", this.inspectDyn($, $.l(V)));
          fail();
        });
        $.if($.both($.eq(this.kind($, $.l(V)), $.i(K_STR)), $.eq(this.kind($, $.l(E)), $.i(K_STR))), () => fenceKey("privateKeyEngine"));
        $.if($.ne(this.kind($, $.l(V)), $.i(K_STR)), () => {
          this.argType($, "options.privateKeyIdentifier", "of type string or one of null or undefined", $.l(V));
          fail();
        });
        this.argType($, "options.privateKeyEngine", "of type string or one of null or undefined", $.l(E));
        fail();
      });
      // ecdhCurve (undefined is the 'auto' default; null is validated)
      $.put(V, get("ecdhCurve"));
      $.if($.not($.orElse($.isNull($.l(V)), $.eq(this.kind($, $.l(V)), $.i(K_UNDEF)))), () => {
        $.if($.ne(this.kind($, $.l(V)), $.i(K_STR)), () => {
          this.argType($, "options.ecdhCurve", "of type string", $.l(V));
          fail();
        });
        $.if($.not(this.streq($, this.dstr($, $.l(V)), this.lit($, "auto"))), () => fenceKey("ecdhCurve"));
      });
      // dhparam
      $.put(V, get("dhparam"));
      $.if($.not(this.nullish($, $.l(V))), () => {
        this.keyOrCert($, "options.dhparam", $.l(V), fail);
        fenceKey("dhparam");
      });
      // crl
      $.put(V, get("crl"));
      $.if($.not(this.nullish($, $.l(V))), () => {
        $.if($.eq(this.kind($, $.l(V)), $.i(K_ARR)), () => {
          $.put(N, arr.len($, $.l(V)));
          $.if($.gt($.l(N), $.i(0)), () => {
            $.put(E, arr.get($, $.l(V), $.i(0)));
            this.keyOrCert($, "options.crl", $.l(E), fail);
            fenceKey("crl");
          });
        }, () => {
          this.keyOrCert($, "options.crl", $.l(V), fail);
          fenceKey("crl");
        });
      });
      // sessionIdContext (sessions are not resumed here: inert)
      $.put(V, get("sessionIdContext"));
      $.if($.not(this.nullish($, $.l(V))), () => {
        $.if($.ne(this.kind($, $.l(V)), $.i(K_STR)), () => {
          this.argType($, "options.sessionIdContext", "of type string", $.l(V));
          fail();
        });
      });
      // pfx
      $.if($.not(this.nullish($, get("pfx"))), () => fenceKey("pfx"));
      // clientCertEngine
      $.put(V, get("clientCertEngine"));
      $.if($.not(this.nullish($, $.l(V))), () => {
        $.if($.eq(this.kind($, $.l(V)), $.i(K_STR)), () => fenceKey("clientCertEngine"));
        this.argType($, "options.clientCertEngine", "of type string or one of null or undefined", $.l(V));
        fail();
      });
      // ticketKeys (inert: no session tickets are resumed)
      $.put(V, get("ticketKeys"));
      $.if($.not(this.nullish($, $.l(V))), () => {
        $.if($.ne(this.kind($, $.l(V)), $.i(K_BYTES)), () => {
          this.argType($, "options.ticketKeys", "an instance of Buffer, TypedArray, or DataView", $.l(V));
          fail();
        });
        $.put(N, $.get(this.BT, 2, $.call(this.deps.dynBytes(), $.l(V))));
        $.if($.ne($.l(N), $.i(48)), () => {
          this.argValue($, "options.ticketKeys", $.call(this.deps.f64ToStr(), $.i2d($.l(N))), "must be exactly 48 bytes");
          fail();
        });
      });
      // sessionTimeout: validateInt32(v, name, 0) (inert)
      $.put(V, get("sessionTimeout"));
      $.if($.not(this.nullish($, $.l(V))), () => {
        $.if($.ne(this.kind($, $.l(V)), $.i(K_NUM)), () => {
          this.argType($, "options.sessionTimeout", "of type number", $.l(V));
          fail();
        });
        $.if($.not($.call(this.int32CheckFn("options.sessionTimeout", 0), $.get(this.DT, 1, $.l(V)))), fail);
      });
      $.do($.l(CTX));
    });
  },

  /** validateInt32(n, name, min): 1, or 0 with ERR_OUT_OF_RANGE pending. */
  int32CheckFn(name: string, min: number): number {
    return this.fn(`int32.${name}`, [F64], [I32], (f, $) => {
      const N = 0;
      $.if($.either($.dne($.raw((c) => {
        c.localGet(N);
        c.f64Trunc();
      }), $.l(N)), $.dne($.dsub($.l(N), $.l(N)), $.d(0))), () => {
        this.throwErr($, "%RangeError", this.cat($, this.lit($, `The value of "${name}" is out of range. It must be an integer. Received `), $.call(this.deps.numReceived(), $.l(N))), "ERR_OUT_OF_RANGE");
        $.ret($.i(0));
      });
      $.if($.either($.dlt($.l(N), $.d(min)), $.dgt($.l(N), $.d(2147483647))), () => {
        this.throwErr($, "%RangeError", this.cat($, this.lit($, `The value of "${name}" is out of range. It must be >= ${min} && <= 2147483647. Received `), $.call(this.deps.numReceived(), $.l(N))), "ERR_OUT_OF_RANGE");
        $.ret($.i(0));
      });
      $.do($.i(1));
    });
  },

  /** tls.Server's constructor over a checked-dynamic options value (and
   * https.Server's around it when `https`) -> ctx (0 = error pending). */
  serverCtxFromDynFn(https: boolean): number {
    return this.fn(`serverCtxDyn${https ? ".https" : ""}`, [this.dynRef, this.strRef], [I32], (f, $) => {
      const [OPTS, API] = [0, 1];
      const O = f.local(this.ref(this.deps.objT()));
      const V = f.local(this.dynRef);
      const CTX = f.local(I32);
      const get = (key: string): X => $.sel(this.dynRef, $.isNull($.l(O)), $.nul(this.DT), $.call(this.deps.objGet(), $.l(O), this.lit($, key)));
      const fail = (): void => $.ret($.i(0));
      const fenceKey = (key: string): void => {
        this.fence($, this.cat($, $.l(API), this.lit($, ` option '${key}'`)));
        $.ret($.i(0));
      };
      $.if($.eq(this.kind($, $.l(OPTS)), $.i(K_OBJ)), () => $.put(O, $.cast(this.deps.objT(), $.get(this.DT, 2, $.l(OPTS)))));
      if (https) {
        // validateObject(opts, 'options') (null takes kEmptyObject)
        $.if($.both($.ne(this.kind($, $.l(OPTS)), $.i(K_OBJ)), $.not(this.nullish($, $.l(OPTS)))), () => {
          this.argType($, "options", "of type object", $.l(OPTS));
          fail();
        });
        // storeHTTPOptions: the http server options this tier's https
        // server does not carry
        for (const k of ["IncomingMessage", "ServerResponse", "requireHostHeader", "joinDuplicateHeaders", "maxHeaderSize", "insecureHTTPParser", "requestTimeout", "headersTimeout", "connectionsCheckingInterval", "keepAliveTimeout", "keepAliveTimeoutBuffer", "uniqueHeaders", "rejectNonStandardBodyWrites", "optimizeEmptyRequests", "shouldUpgradeCallback", "maxHeadersCount"]) {
          $.if($.not($.orElse($.isNull(get(k)), $.eq(this.kind($, get(k)), $.i(K_UNDEF)))), () => fenceKey(k));
        }
      } else {
        // options: a function, an object or null, else ERR_INVALID_ARG_TYPE
        $.if($.both($.ne(this.kind($, $.l(OPTS)), $.i(K_OBJ)), $.not(this.nullish($, $.l(OPTS)))), () => {
          this.argType($, "options", "an instance of Object", $.l(OPTS));
          fail();
        });
      }
      // this.requestCert = options.requestCert === true
      $.put(V, get("requestCert"));
      $.if($.andThen(this.isKind($, $.l(V), K_BOOL), $.dne($.get(this.DT, 1, $.l(V)), $.d(0))), () => fenceKey("requestCert"));
      $.if($.both(this.truthy($, get("ALPNCallback")), this.truthy($, get("ALPNProtocols"))), () => {
        this.throwErr($, "%TypeError", this.lit($, "The ALPNCallback and ALPNProtocols TLS options are mutually exclusive"), "ERR_TLS_ALPN_CALLBACK_WITH_PROTOCOLS");
        fail();
      });
      $.if(this.truthy($, get("ALPNProtocols")), () => fenceKey("ALPNProtocols"));
      // setSecureContext(options)
      $.put(CTX, $.call(this.ctxFromDynFn(true), $.l(OPTS), $.i(1), $.l(API)));
      $.if($.eq($.l(CTX), $.i(0)), fail);
      // options.handshakeTimeout || 120000: validateNumber (the timer is
      // not modelled: SEMANTICS.md S090)
      $.put(V, get("handshakeTimeout"));
      $.if($.both(this.truthy($, $.l(V)), $.ne(this.kind($, $.l(V)), $.i(K_NUM))), () => {
        this.argType($, "options.handshakeTimeout", "of type number", $.l(V));
        fail();
      });
      $.if(this.truthy($, get("ALPNCallback")), () => fenceKey("ALPNCallback"));
      for (const k of ["SNICallback", "pskCallback", "pskIdentityHint"]) {
        $.put(V, get(k));
        $.if(this.truthy($, $.l(V)), () => {
          if (k === "pskIdentityHint") {
            $.if($.ne(this.kind($, $.l(V)), $.i(K_STR)), () => {
              this.argType($, `options.${k}`, "of type string", $.l(V));
              fail();
            });
          } else {
            $.if($.ne(this.kind($, $.l(V)), $.i(K_FUNC)), () => {
              this.argType($, `options.${k}`, "of type function", $.l(V));
              fail();
            });
          }
          fenceKey(k);
        });
      }
      // net.Server(options): the members a TLS server here does not carry
      for (const k of ["allowHalfOpen", "pauseOnConnect", ...(https ? [] : ["noDelay"]), "keepAlive", "highWaterMark", "blockList", "enableTrace"]) {
        $.if(this.truthy($, get(k)), () => fenceKey(k));
      }
      $.do($.l(CTX));
    });
  },
} satisfies ThisType<TlsBuilder> & PartMethods;

declare module "../tls.js" {
  interface TlsBuilder {
    versionFn: (typeof tlsSecureContextPart)["versionFn"];
    keyOrCert: (typeof tlsSecureContextPart)["keyOrCert"];
    ctxFromDynFn: (typeof tlsSecureContextPart)["ctxFromDynFn"];
    int32CheckFn: (typeof tlsSecureContextPart)["int32CheckFn"];
    serverCtxFromDynFn: (typeof tlsSecureContextPart)["serverCtxFromDynFn"];
  }
}
