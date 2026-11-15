using System;
using System.Numerics;
using System.Security.Cryptography;

static class Ed25519
{
    static readonly BigInteger P = (BigInteger.One << 255) - 19;
    static readonly BigInteger L = BigInteger.Parse("7237005577332262213973186563042994240857116359379907606001950938285454250989");
    static readonly BigInteger D;
    static readonly BigInteger Bx = BigInteger.Parse("15112221349535400772501151409588531511454012693041857206046113283949847762202");
    static readonly BigInteger By = BigInteger.Parse("46316835694926478169428394003475163141307993866256225615783033603165251855960");

    static Ed25519()
    {
        D = Mod(-121665 * ModInverse(121666, P), P);
    }

    public static byte[] PublicFromSeed(byte[] seed)
    {
        BigInteger a;
        Point point;
        Expand(seed, out a, out point);
        return EncodePoint(point);
    }

    public static byte[] Sign(byte[] seed, byte[] message)
    {
        if (seed == null || seed.Length != 32) throw new ArgumentException("seed");
        if (message == null) message = new byte[0];
        byte[] digest = SHA512.Create().ComputeHash(seed);
        byte[] prefix = new byte[32];
        Buffer.BlockCopy(digest, 32, prefix, 0, 32);
        BigInteger a;
        Point publicPoint;
        Expand(seed, out a, out publicPoint);
        byte[] publicKey = EncodePoint(publicPoint);
        byte[] rInput = new byte[32 + message.Length];
        Buffer.BlockCopy(prefix, 0, rInput, 0, 32);
        Buffer.BlockCopy(message, 0, rInput, 32, message.Length);
        BigInteger r = FromLe(SHA512.Create().ComputeHash(rInput)) % L;
        byte[] encodedR = EncodePoint(ScalarMul(r, Base()));
        byte[] kInput = new byte[64 + message.Length];
        Buffer.BlockCopy(encodedR, 0, kInput, 0, 32);
        Buffer.BlockCopy(publicKey, 0, kInput, 32, 32);
        Buffer.BlockCopy(message, 0, kInput, 64, message.Length);
        BigInteger k = FromLe(SHA512.Create().ComputeHash(kInput)) % L;
        BigInteger s = (r + k * a) % L;
        byte[] signature = new byte[64];
        Buffer.BlockCopy(encodedR, 0, signature, 0, 32);
        Buffer.BlockCopy(ToLe(s, 32), 0, signature, 32, 32);
        return signature;
    }

    static void Expand(byte[] seed, out BigInteger scalar, out Point point)
    {
        byte[] digest = SHA512.Create().ComputeHash(seed);
        byte[] clamped = new byte[32];
        Buffer.BlockCopy(digest, 0, clamped, 0, 32);
        clamped[0] &= 248;
        clamped[31] &= 63;
        clamped[31] |= 64;
        scalar = FromLe(clamped);
        point = ScalarMul(scalar, Base());
    }

    struct Point
    {
        public BigInteger X, Y, Z, T;
    }

    static Point Base()
    {
        Point point = new Point();
        point.X = Bx;
        point.Y = By;
        point.Z = BigInteger.One;
        point.T = Mod(Bx * By, P);
        return point;
    }

    static Point ScalarMul(BigInteger scalar, Point point)
    {
        Point result = new Point();
        result.X = BigInteger.Zero;
        result.Y = BigInteger.One;
        result.Z = BigInteger.One;
        result.T = BigInteger.Zero;
        byte[] bytes = ToLe(scalar, 32);
        for (int i = 255; i >= 0; i--)
        {
            result = Add(result, result);
            if ((bytes[i / 8] & (1 << (i % 8))) != 0) result = Add(result, point);
        }
        return result;
    }

    static Point Add(Point p, Point q)
    {
        BigInteger a = Mod((p.Y - p.X) * (q.Y - q.X), P);
        BigInteger b = Mod((p.Y + p.X) * (q.Y + q.X), P);
        BigInteger c = Mod(2 * D * p.T * q.T, P);
        BigInteger d = Mod(2 * p.Z * q.Z, P);
        BigInteger e = Mod(b - a, P);
        BigInteger f = Mod(d - c, P);
        BigInteger g = Mod(d + c, P);
        BigInteger h = Mod(b + a, P);
        Point r = new Point();
        r.X = Mod(e * f, P);
        r.Y = Mod(g * h, P);
        r.T = Mod(e * h, P);
        r.Z = Mod(f * g, P);
        return r;
    }

    static byte[] EncodePoint(Point point)
    {
        BigInteger zInv = ModInverse(point.Z, P);
        BigInteger x = Mod(point.X * zInv, P);
        BigInteger y = Mod(point.Y * zInv, P);
        byte[] encoded = ToLe(y, 32);
        if (!x.IsEven) encoded[31] |= 0x80;
        return encoded;
    }

    static BigInteger Mod(BigInteger value, BigInteger modulus)
    {
        value %= modulus;
        if (value.Sign < 0) value += modulus;
        return value;
    }

    static BigInteger ModInverse(BigInteger value, BigInteger modulus)
    {
        return BigInteger.ModPow(Mod(value, modulus), modulus - 2, modulus);
    }

    static BigInteger FromLe(byte[] bytes)
    {
        byte[] copy = new byte[bytes.Length + 1];
        Buffer.BlockCopy(bytes, 0, copy, 0, bytes.Length);
        return new BigInteger(copy);
    }

    static byte[] ToLe(BigInteger value, int length)
    {
        byte[] raw = value.ToByteArray();
        byte[] output = new byte[length];
        Buffer.BlockCopy(raw, 0, output, 0, Math.Min(length, raw.Length));
        return output;
    }
}
