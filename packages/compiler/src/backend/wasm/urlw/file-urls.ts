/* UrlEngine part: file URLs (getPathFromURLPosix, fileURLToPath,
 * pathToFileURL).
 *
 * Installed on UrlEngine.prototype by installPart (url-whatwg.ts). */
import type { X } from "../asm.js";
import { I32 } from "../module.js";
import { T_FILE, U_TYPE, U_PATH } from "./layout.js";
import type { UrlEngine } from "../url-whatwg.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const urlwFileUrlsPart = {
  /* ── file URLs (getPathFromURLPosix, pathToFileURL) ───────────────── */

  /** fileURLToPath(url) on posix; errors pending (and null) on failure. */
  fileToPathFn(): number {
    return this.fn("fileToPath", [this.urlRef()], [this.sRef], (f, $) => {
      const U = 0;
      const P = f.local(this.sRef);
      const N = f.local(I32);
      const I = f.local(I32);
      const PCT = f.local(I32);
      const cu = (i: X): X => $.agetU(this.S, $.l(P), i);
      $.if($.ne($.get(this.urlType(), U_TYPE, $.l(U)), $.i(T_FILE)), () => {
        this.throwType($, "The URL must be of scheme file", "ERR_INVALID_URL_SCHEME");
        $.ret($.nul(this.S));
      });
      $.if($.gt($.alen($.call(this.hostnameFn(), $.l(U))), $.i(0)), () => {
        this.throwType($, 'File URL host must be "localhost" or empty on linux', "ERR_INVALID_FILE_URL_HOST");
        $.ret($.nul(this.S));
      });
      $.put(P, $.get(this.urlType(), U_PATH, $.l(U)));
      $.put(N, $.alen($.l(P)));
      $.for(I, $.i(0), $.l(N), () => {
        $.if($.eq(cu($.l(I)), $.i(37)), () => {
          $.put(PCT, $.i(1));
          $.if($.andThen($.lt($.add($.l(I), $.i(2)), $.l(N)), $.both($.eq(cu($.add($.l(I), $.i(1))), $.i(50)), $.eq($.or(cu($.add($.l(I), $.i(2))), $.i(0x20)), $.i(102)))), () => {
            this.throwType($, "File URL path must not include encoded / characters", "ERR_INVALID_FILE_URL_PATH");
            $.ret($.nul(this.S));
          });
        });
      });
      $.if($.l(PCT), () => $.ret($.call(this.deps.decodeUriComponent(), $.l(P))));
      $.do($.l(P));
    });
  },

  /** fileURLToPath(string) */
  fileStrToPathFn(): number {
    return this.fn("fileStrToPath", [this.sRef], [this.sRef], (f, $) => {
      const U = f.local(this.urlRef());
      $.put(U, $.call(this.newFn(), $.l(0)));
      $.if($.isNull($.l(U)), () => $.ret($.nul(this.S)));
      $.do($.call(this.fileToPathFn(), $.l(U)));
    });
  },

  /** pathToFileURL(path) on posix (node_url.cc EncodePathChars over the
   * resolved path's UTF-8). */
  pathToFileFn(): number {
    return this.fn("pathToFile", [this.sRef], [this.urlRef()], (f, $) => {
      const P = 0;
      const R = f.local(this.sRef);
      const BY = f.local(this.bRef);
      const O = f.local(this.obRef);
      const I = f.local(I32);
      const B = f.local(I32);
      const U = f.local(this.urlRef());
      $.put(R, $.call(this.deps.resolve1(), $.l(P)));
      $.if($.andThen($.gt($.alen($.l(P)), $.i(0)), $.eq($.agetU(this.S, $.l(P), $.sub($.alen($.l(P)), $.i(1))), $.i(47))), () => {
        $.if($.orElse($.not($.alen($.l(R))), $.ne($.agetU(this.S, $.l(R), $.sub($.alen($.l(R)), $.i(1))), $.i(47))), () => {
          $.put(R, $.call(this.concat1Fn(), $.l(R)));
        });
      });
      $.put(BY, $.call(this.utf8Fn(), $.l(R)));
      $.put(O, this.obNew($));
      this.pushLit($, $.l(O), "file://");
      const enc: [string, string][] = [["\0", "%00"], ["\t", "%09"], ["\n", "%0A"], ["\r", "%0D"], [" ", "%20"], ['"', "%22"], ["#", "%23"], ["%", "%25"], ["?", "%3F"], ["[", "%5B"], ["\\", "%5C"], ["]", "%5D"], ["^", "%5E"], ["|", "%7C"], ["~", "%7E"]];
      $.for(I, $.i(0), $.alen($.l(BY)), () => {
        $.put(B, this.u8($, $.l(BY), $.l(I)));
        let chain = (): void => this.push($, $.l(O), $.l(B));
        for (const [c, e] of enc.slice().reverse()) {
          const next = chain;
          chain = () => $.if($.eq($.l(B), $.i(c.charCodeAt(0))), () => this.pushLit($, $.l(O), e), next);
        }
        chain();
      });
      $.put(U, $.call(this.parseFn(), $.call(this.obToBytesFn(), $.l(O))));
      $.if($.isNull($.l(U)), () => this.throwType($, "Invalid URL", "ERR_INVALID_URL"));
      $.do($.l(U));
    });
  },

  /** s + "/" */
  concat1Fn(): number {
    return this.fn("slashAppend", [this.sRef], [this.sRef], (f, $) => {
      const R = f.local(this.sRef);
      $.put(R, $.anew(this.S, $.add($.alen($.l(0)), $.i(1))));
      $.do($.l(R), $.i(0), $.l(0), $.i(0), $.alen($.l(0)));
      $.c.arrayCopy(this.S, this.S);
      $.aset(this.S, $.l(R), $.alen($.l(0)), $.i(47));
      $.do($.l(R));
    });
  },
} satisfies ThisType<UrlEngine> & PartMethods;

declare module "../url-whatwg.js" {
  interface UrlEngine {
    fileToPathFn: (typeof urlwFileUrlsPart)["fileToPathFn"];
    fileStrToPathFn: (typeof urlwFileUrlsPart)["fileStrToPathFn"];
    pathToFileFn: (typeof urlwFileUrlsPart)["pathToFileFn"];
    concat1Fn: (typeof urlwFileUrlsPart)["concat1Fn"];
  }
}
