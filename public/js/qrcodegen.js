'use strict';

const QRSelf = (() => {
  const ECC = { L: 0, M: 1, Q: 2, H: 3 };
  const ECC_FORMAT_BITS = [1, 0, 3, 2];

  const ECC_CODEWORDS_PER_BLOCK = [
    [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
    [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30]
  ];

  const NUM_ERROR_CORRECTION_BLOCKS = [
    [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
    [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
    [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
    [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81]
  ];

  const getNumRawDataModules = ver => {
    let result = (16 * ver + 128) * ver + 64;
    if (ver >= 2) {
      const numAlign = Math.floor(ver / 7) + 2;
      result -= (25 * numAlign - 10) * numAlign - 55;
      if (ver >= 7) result -= 36;
    }
    return result;
  };

  const getNumDataCodewords = (ver, ecl) =>
    Math.floor(getNumRawDataModules(ver) / 8) -
    ECC_CODEWORDS_PER_BLOCK[ecl][ver] * NUM_ERROR_CORRECTION_BLOCKS[ecl][ver];

  const getAlignmentPatternPositions = ver => {
    if (ver === 1) return [];
    const numAlign = Math.floor(ver / 7) + 2;
    const step = (ver === 32) ? 26 : Math.ceil((ver * 4 + 4) / (numAlign * 2 - 2)) * 2;
    const result = [6];
    for (let pos = ver * 4 + 10; result.length < numAlign; pos -= step)
      result.splice(1, 0, pos);
    return result;
  };

  const gfMul = (x, y) => {
    let z = 0;
    for (let i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11D);
      z ^= ((y >>> i) & 1) * x;
    }
    return z & 0xFF;
  };

  const rsComputeDivisor = degree => {
    const result = new Array(degree).fill(0);
    result[degree - 1] = 1;
    let root = 1;
    for (let i = 0; i < degree; i++) {
      for (let j = 0; j < degree; j++) {
        result[j] = gfMul(result[j], root);
        if (j + 1 < degree) result[j] ^= result[j + 1];
      }
      root = gfMul(root, 0x02);
    }
    return result;
  };

  const rsGetRemainder = (data, divisor) => {
    const result = new Array(divisor.length).fill(0);
    for (const b of data) {
      const factor = b ^ result.shift();
      result.push(0);
      divisor.forEach((coef, i) => { result[i] ^= gfMul(coef, factor); });
    }
    return result;
  };

  const addEccAndInterleave = (data, ver, ecl) => {
    const numBlocks = NUM_ERROR_CORRECTION_BLOCKS[ecl][ver];
    const blockEccLen = ECC_CODEWORDS_PER_BLOCK[ecl][ver];
    const rawCodewords = Math.floor(getNumRawDataModules(ver) / 8);
    const numShortBlocks = numBlocks - rawCodewords % numBlocks;
    const shortBlockLen = Math.floor(rawCodewords / numBlocks);

    const blocks = [];
    const rsDiv = rsComputeDivisor(blockEccLen);
    for (let i = 0, k = 0; i < numBlocks; i++) {
      const dat = data.slice(k, k + shortBlockLen - blockEccLen + (i < numShortBlocks ? 0 : 1));
      k += dat.length;
      const ecc = rsGetRemainder(dat, rsDiv);
      if (i < numShortBlocks) dat.push(0);
      blocks.push(dat.concat(ecc));
    }

    const result = [];
    for (let i = 0; i < blocks[0].length; i++) {
      blocks.forEach((block, j) => {
        if (i !== shortBlockLen - blockEccLen || j >= numShortBlocks)
          result.push(block[i]);
      });
    }
    return result;
  };

  const toBits = (val, len) => {
    const bits = [];
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    return bits;
  };

  const getBit = (val, i) => ((val >>> i) & 1) !== 0;

  const encodeCodewords = (bytes, version) => {
    const bits = [0, 1, 0, 0];
    bits.push(...toBits(bytes.length, version <= 9 ? 8 : 16));
    bytes.forEach(b => bits.push(...toBits(b, 8)));
    return bits;
  };

  const buildMatrix = (version, ecl, allCodewords, msk) => {
    const size = version * 4 + 17;
    const modules = Array.from({ length: size }, () => new Array(size).fill(false));
    const isFunction = Array.from({ length: size }, () => new Array(size).fill(false));
    const setFn = (x, y, dark) => { modules[y][x] = dark; isFunction[y][x] = true; };

    const drawFinder = (cx, cy) => {
      for (let dy = -4; dy <= 4; dy++)
        for (let dx = -4; dx <= 4; dx++) {
          const dist = Math.max(Math.abs(dx), Math.abs(dy));
          const x = cx + dx, y = cy + dy;
          if (x >= 0 && x < size && y >= 0 && y < size)
            setFn(x, y, dist !== 2 && dist !== 4);
        }
    };
    drawFinder(3, 3);
    drawFinder(size - 4, 3);
    drawFinder(3, size - 4);

    const alignPos = getAlignmentPatternPositions(version);
    for (let i = 0; i < alignPos.length; i++)
      for (let j = 0; j < alignPos.length; j++) {
        if ((i === 0 && j === 0) || (i === 0 && j === alignPos.length - 1) ||
            (i === alignPos.length - 1 && j === 0)) continue;
        for (let dy = -2; dy <= 2; dy++)
          for (let dx = -2; dx <= 2; dx++)
            setFn(alignPos[j] + dx, alignPos[i] + dy,
              Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }

    for (let i = 8; i < size - 8; i++) {
      setFn(i, 6, i % 2 === 0);
      setFn(6, i, i % 2 === 0);
    }

    let fmtRem = ECC_FORMAT_BITS[ecl] << 3 | msk;
    for (let i = 0; i < 10; i++) fmtRem = (fmtRem << 1) ^ ((fmtRem >>> 9) * 0x537);
    const fmtBits = ((ECC_FORMAT_BITS[ecl] << 3 | msk) << 10 | fmtRem) ^ 0x5412;

    for (let i = 0; i <= 5; i++) setFn(8, i, getBit(fmtBits, i));
    setFn(8, 7, getBit(fmtBits, 6));
    setFn(8, 8, getBit(fmtBits, 7));
    setFn(7, 8, getBit(fmtBits, 8));
    for (let i = 9; i < 15; i++) setFn(14 - i, 8, getBit(fmtBits, i));

    for (let i = 0; i < 8; i++) setFn(size - 1 - i, 8, getBit(fmtBits, i));
    for (let i = 8; i < 15; i++) setFn(8, size - 15 + i, getBit(fmtBits, i));
    setFn(8, size - 8, true);

    if (version >= 7) {
      let verRem = version;
      for (let i = 0; i < 12; i++) verRem = (verRem << 1) ^ ((verRem >>> 11) * 0x1F25);
      const verBits = (version << 12) | verRem;
      for (let i = 0; i < 18; i++) {
        const bit = getBit(verBits, i);
        const a = size - 11 + i % 3;
        const b = Math.floor(i / 3);
        setFn(a, b, bit);
        setFn(b, a, bit);
      }
    }

    let i = 0;
    const totalBits = allCodewords.length * 8;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) {
        for (let j = 0; j < 2; j++) {
          const x = right - j;
          const upward = ((right + 1) & 2) === 0;
          const y = upward ? size - 1 - vert : vert;
          if (!isFunction[y][x] && i < totalBits) {
            modules[y][x] = getBit(allCodewords[i >>> 3], 7 - (i & 7));
            i++;
          }
        }
      }
    }

    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        if (isFunction[y][x]) continue;
        let invert = false;
        switch (msk) {
          case 0: invert = (x + y) % 2 === 0; break;
          case 1: invert = y % 2 === 0; break;
          case 2: invert = x % 3 === 0; break;
          case 3: invert = (x + y) % 3 === 0; break;
          case 4: invert = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; break;
          case 5: invert = x * y % 2 + x * y % 3 === 0; break;
          case 6: invert = (x * y % 2 + x * y % 3) % 2 === 0; break;
          default: invert = ((x + y) % 2 + x * y % 3) % 2 === 0; break;
        }
        if (invert) modules[y][x] = !modules[y][x];
      }

    return { modules, size };
  };

  const countPenalty = (modules, size) => {
    let result = 0;

    const lineRuns = get => {
      let score = 0;
      for (let a = 0; a < size; a++) {
        let runColor = get(a, 0), runLen = 0;
        for (let b = 0; b < size; b++) {
          if (get(a, b) === runColor) {
            runLen++;
            if (runLen === 5) score += 3;
            else if (runLen > 5) score++;
          } else {
            runColor = get(a, b);
            runLen = 1;
          }
        }
      }
      return score;
    };
    result += lineRuns((a, b) => modules[a][b]);
    result += lineRuns((a, b) => modules[b][a]);

    const isLight = (x, y) => x >= 0 && x < size && y >= 0 && y < size ? !modules[y][x] : true;
    const finderLike = getCell => {
      let score = 0;
      for (let a = 0; a < size; a++)
        for (let b = 0; b <= size - 7; b++) {
          const d = getCell(a, b), l = !d;
          if (getCell(a, b + 1) !== l || getCell(a, b + 2) !== d ||
              getCell(a, b + 3) !== d || getCell(a, b + 4) !== d ||
              getCell(a, b + 5) !== l || getCell(a, b + 6) !== d) continue;
          const lightBefore = isLight(b - 1, a) && isLight(b - 2, a) &&
                              isLight(b - 3, a) && isLight(b - 4, a);
          const lightAfter = isLight(b + 7, a) && isLight(b + 8, a) &&
                             isLight(b + 9, a) && isLight(b + 10, a);
          if (lightBefore && lightAfter) score += 40;
          else if (lightBefore || lightAfter) score += 40;
        }
      return score;
    };
    result += finderLike((a, b) => modules[a][b]);
    result += finderLike((a, b) => modules[b][a]);

    for (let y = 0; y < size - 1; y++)
      for (let x = 0; x < size - 1; x++) {
        const c = modules[y][x];
        if (c === modules[y][x + 1] && c === modules[y + 1][x] && c === modules[y + 1][x + 1])
          result += 3;
      }

    let dark = 0;
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) if (modules[y][x]) dark++;
    const total = size * size;
    const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
    return result + k * 10;
  };

  function encodeText(text, opts = {}) {
    const ecl = ECC[opts.ecc || 'M'] ?? ECC.M;
    const minVer = opts.minVersion || 1;
    const maxVer = opts.maxVersion || 40;
    const bytes = Array.from(new TextEncoder().encode(String(text)));

    let version = minVer;
    for (; version <= maxVer; version++) {
      const capBits = getNumDataCodewords(version, ecl) * 8;
      const needed = 4 + (version <= 9 ? 8 : 16) + bytes.length * 8;
      if (needed <= capBits) break;
    }
    if (version > maxVer) throw new Error('Data too long to encode.');

    const numDataCodewords = getNumDataCodewords(version, ecl);
    const bitBuf = encodeCodewords(bytes, version);
    bitBuf.push(...toBits(0, Math.min(4, numDataCodewords * 8 - bitBuf.length)));
    while (bitBuf.length % 8 !== 0) bitBuf.push(0);

    const dataCodewords = [];
    for (let i = 0; i < bitBuf.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bitBuf[i + j];
      dataCodewords.push(b);
    }
    for (let padByte = 0xEC; dataCodewords.length < numDataCodewords; padByte ^= 0xEC ^ 0x11)
      dataCodewords.push(padByte);

    const allCodewords = addEccAndInterleave(dataCodewords, version, ecl);

    let bestModules = null, bestPenalty = Infinity, bestMask = 0;
    for (let msk = 0; msk < 8; msk++) {
      const { modules, size } = buildMatrix(version, ecl, allCodewords, msk);
      const p = countPenalty(modules, size);
      if (p < bestPenalty) { bestPenalty = p; bestModules = modules; bestMask = msk; }
    }

    return {
      version,
      mask: bestMask,
      size: bestModules.length,
      getModule(x, y) { return bestModules[y][x]; },
      modules: bestModules,
      toSvgPath(margin = 0) {
        let path = '';
        for (let y = 0; y < bestModules.length; y++)
          for (let x = 0; x < bestModules.length; x++)
            if (bestModules[y][x]) path += `M${x + margin},${y + margin}h1v1h-1z`;
        return path;
      }
    };
  }

  return { encodeText };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = QRSelf;
if (typeof window !== 'undefined') window.QRSelf = QRSelf;
