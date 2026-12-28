//! A work ZIP is a transport for exactly two data blobs. No entry name is
//! ever joined to a filesystem path. Inspect both headers before inflating.
use crate::{
    manifest::{MAX_MANIFEST, MAX_MODEL, MAX_ZIP},
    Result,
};
const BAD: &str = "作品 ZIP 已损坏或格式不支持。根目录只应包含 manifest.json 和 model.glb。";

pub fn unpack(data: &[u8]) -> Result<(Vec<u8>, Vec<u8>)> {
    if !(22..=MAX_ZIP).contains(&data.len()) {
        return Err("作品 ZIP 最大 33 MiB。".into());
    }
    let short = |i: usize| {
        data.get(i..i + 2)
            .map(|b| u16::from_le_bytes([b[0], b[1]]) as usize)
            .ok_or(BAD)
    };
    let int = |i: usize| {
        data.get(i..i + 4)
            .map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize)
            .ok_or(BAD)
    };
    let end = (data.len().saturating_sub(65557)..=data.len() - 22)
        .rev()
        .find(|&i| int(i) == Ok(0x06054b50) && short(i + 20) == Ok(data.len() - i - 22))
        .ok_or(BAD)?;
    let dir = int(end + 16)?;
    if int(end + 4)? != 0
        || short(end + 8)? != 2
        || short(end + 10)? != 2
        || dir + int(end + 12)? != end
    {
        return Err(BAD.into());
    }
    let mut c = dir;
    let mut files = [None, None];
    for _ in 0..2 {
        let attr = int(c + 38)?;
        if int(c)? != 0x02014b50
            || short(c + 34)? != 0
            || !matches!(attr >> 28, 0 | 8)
            || attr & 16 != 0
        {
            return Err(BAD.into());
        }
        let (flags, method, crc, packed, size, n, local) = (
            short(c + 8)?,
            short(c + 10)?,
            int(c + 16)?,
            int(c + 20)?,
            int(c + 24)?,
            short(c + 28)?,
            int(c + 42)?,
        );
        if flags & 0x2041 != 0 || !matches!(method, 0 | 8) {
            return Err("请使用未加密的 ZIP，压缩方式选存储或 Deflate。".into());
        }
        let name = data.get(c + 46..c + 46 + n).ok_or(BAD)?;
        let (index, max) = match name {
            b"model.glb" => (0, MAX_MODEL),
            b"manifest.json" => (1, MAX_MANIFEST),
            _ => return Err(BAD.into()),
        };
        if files[index].is_some()
            || !(1..=max).contains(&size)
            || packed == 0
            || int(local)? != 0x04034b50
            || short(local + 6)? != flags
            || short(local + 8)? != method
            || short(local + 26)? != n
            || data.get(local + 30..local + 30 + n) != Some(name)
            || flags & 8 == 0
                && (int(local + 14)? != crc
                    || int(local + 18)? != packed
                    || int(local + 22)? != size)
        {
            return Err(BAD.into());
        }
        let start = local + 30 + n + short(local + 28)?;
        let finish = start + packed;
        if finish > dir
            || files
                .iter()
                .flatten()
                .any(|&(a, _, b, _, _, _)| finish > a && local < b)
        {
            return Err(BAD.into());
        }
        files[index] = Some((local, start, finish, method, size, crc));
        c += 46 + n + short(c + 30)? + short(c + 32)?;
    }
    if c != end {
        return Err(BAD.into());
    }
    let read = |i: usize| -> Result<Vec<u8>> {
        let (_, a, b, method, size, crc) = files[i].ok_or(BAD)?;
        let src = &data[a..b];
        let bytes = if method == 0 && src.len() == size {
            src.to_vec()
        } else if method == 8 {
            miniz_oxide::inflate::decompress_to_vec_with_limit(src, size).map_err(|_| BAD)?
        } else {
            return Err(BAD.into());
        };
        if bytes.len() != size || crc32fast::hash(&bytes) as usize != crc {
            return Err("作品 ZIP 校验失败，文件可能已经损坏。".into());
        }
        Ok(bytes)
    };
    let json = read(1)?;
    Ok((read(0)?, json))
}

pub fn pack(model: &[u8], json: &[u8]) -> Result<Vec<u8>> {
    if !(1..=MAX_MODEL).contains(&model.len()) || !(1..=MAX_MANIFEST).contains(&json.len()) {
        return Err(BAD.into());
    }
    let mut zip = Vec::new();
    let mut dir = Vec::new();
    for (name, raw) in [("manifest.json", json), ("model.glb", model)] {
        let local = zip.len() as u32;
        let packed = miniz_oxide::deflate::compress_to_vec(raw, 6);
        let (method, body) = if packed.len() < raw.len() {
            (8u16, packed.as_slice())
        } else {
            (0, raw)
        };
        zip.extend(0x04034b50u32.to_le_bytes());
        dir.extend(0x02014b50u32.to_le_bytes());
        dir.extend(0x0314u16.to_le_bytes());
        for header in [&mut zip, &mut dir] {
            for val in [20, 0, method, 0, 0x2821] {
                header.extend(val.to_le_bytes())
            }
            for val in [crc32fast::hash(raw), body.len() as u32, raw.len() as u32] {
                header.extend(val.to_le_bytes())
            }
            header.extend((name.len() as u32).to_le_bytes());
        }
        dir.extend([0; 6]);
        dir.extend(0x81a40000u32.to_le_bytes());
        dir.extend(local.to_le_bytes());
        dir.extend(name.as_bytes());
        zip.extend(name.as_bytes());
        zip.extend(body);
    }
    let offset = zip.len() as u32;
    zip.extend(&dir);
    for val in [0x06054b50u32, 0, 0x00020002, dir.len() as u32, offset] {
        zip.extend(val.to_le_bytes())
    }
    zip.extend([0; 2]);
    if zip.len() > MAX_ZIP {
        return Err("作品 ZIP 最大 33 MiB。".into());
    }
    Ok(zip)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn roundtrip_and_reject_damage() {
        let input = vec![17; 4000];
        let mut zip = pack(&input, b"{}").unwrap();
        assert_eq!(unpack(&zip).unwrap(), (input, b"{}".to_vec()));
        for n in 0..zip.len() {
            assert!(unpack(&zip[..n]).is_err())
        }
        zip[43] ^= 1;
        assert!(unpack(&zip).is_err());
        let mut zip = pack(b"x", b"j").unwrap();
        zip[30] = b'/';
        assert!(unpack(&zip).is_err());
    }
}
