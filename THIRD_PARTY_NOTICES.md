# Third-party notices

## nyanshiba/muse-tan

The X (Twitter) digest format, post shaping and photo saving in `src/fetchers/x/` (`digest.ts`, `posts.ts`, `media.ts`) come from a TypeScript port, with changes, of `x_thread.py` from https://github.com/nyanshiba/muse-tan (original `x-thread` by nyanshiba, port and extensions by Museたん, article fallback by swizardlv). The ways of reading X (`xapi.ts`, `fxtwitter.ts`, `oembed.ts`) were rewritten in December 2026, after X closed the endpoints the port read. The ported code is used under the following license:

```
MIT License

Copyright (c) 2026 nyanshiba

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
