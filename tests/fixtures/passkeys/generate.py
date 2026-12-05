"""Regenerate tests/fixtures/passkeys/vectors.json (#1258).

A passkey (ES256) as a browser would send it to Score: its registration, and
sign-ins signed with its key by the OpenSSL CLI, so that the specs check the
app against responses it did not make itself. Adapted from Soli's own
tests/fixtures/webauthn/generate.py.

    python3 tests/fixtures/passkeys/generate.py [workdir]

rp_id is localhost, the origin http://localhost:5011, the user handle
"passkey-spec-user" (the key of the account the specs make). The key made is
not kept: only its public half is in the vectors.
"""
import base64, hashlib, json, os, struct, subprocess, sys, tempfile

D = sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp()
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "vectors.json")
RP = "localhost"
ORIGIN = "http://localhost:5011"
USER = b"passkey-spec-user"


def b64u(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def run(*a, inp=None):
    return subprocess.run(a, input=inp, capture_output=True, check=True).stdout


def head(mt, v):
    if v < 24:
        return bytes([mt << 5 | v])
    if v < 256:
        return bytes([mt << 5 | 24, v])
    if v < 65536:
        return bytes([mt << 5 | 25]) + v.to_bytes(2, "big")
    return bytes([mt << 5 | 26]) + v.to_bytes(4, "big")


def cbor(o):
    if isinstance(o, bool):
        return bytes([0xF5 if o else 0xF4])
    if isinstance(o, int):
        return head(0, o) if o >= 0 else head(1, -1 - o)
    if isinstance(o, bytes):
        return head(2, len(o)) + o
    if isinstance(o, str):
        b = o.encode()
        return head(3, len(b)) + b
    if isinstance(o, dict):
        return head(5, len(o)) + b"".join(cbor(k) + cbor(v) for k, v in o.items())
    raise TypeError(o)


key = os.path.join(D, "ec.pem")
run("openssl", "ecparam", "-name", "prime256v1", "-genkey", "-noout", "-out", key)
point = run("openssl", "ec", "-in", key, "-pubout", "-outform", "DER")[-65:]
cose = {1: 2, 3: -7, -1: 1, -2: point[1:33], -3: point[33:]}
rp_hash = hashlib.sha256(RP.encode()).digest()
cred = hashlib.sha256(b"score-passkey").digest()[:16]


def client_data(kind, challenge):
    return json.dumps({"type": kind, "challenge": challenge, "origin": ORIGIN, "crossOrigin": False}, separators=(",", ":")).encode()


def challenge(name):
    return b64u(hashlib.sha256(name.encode()).digest())


# Registration: user present and verified, backup eligible, attested data.
reg_challenge = challenge("register")
auth_data = rp_hash + bytes([0x01 | 0x04 | 0x08 | 0x40]) + struct.pack(">I", 0) + bytes(16) + struct.pack(">H", len(cred)) + cred + cbor(cose)
reg_client = client_data("webauthn.create", reg_challenge)
registration = {
    "id": b64u(cred), "rawId": b64u(cred), "type": "public-key", "clientExtensionResults": {},
    "response": {"clientDataJSON": b64u(reg_client), "attestationObject": b64u(cbor({"fmt": "none", "attStmt": {}, "authData": auth_data})), "transports": ["internal", "hybrid"]},
}


def sign_in(name, flags, count, user):
    chal = challenge(name)
    data = rp_hash + bytes([flags]) + struct.pack(">I", count)
    client = client_data("webauthn.get", chal)
    signature = run("openssl", "dgst", "-sha256", "-sign", key, inp=data + hashlib.sha256(client).digest())
    return {
        "challenge": chal,
        "credential": {
            "id": b64u(cred), "rawId": b64u(cred), "type": "public-key", "clientExtensionResults": {},
            "response": {"clientDataJSON": b64u(client), "authenticatorData": b64u(data), "signature": b64u(signature), "userHandle": b64u(user)},
        },
    }


out = {
    "rp_id": RP,
    "origin": ORIGIN,
    "user_key": USER.decode(),
    "credential_id": b64u(cred),
    "registration": registration,
    "registration_challenge": reg_challenge,
    # Verified (UV), counter 1.
    "sign_in": sign_in("sign-in", 0x01 | 0x04 | 0x08, 1, USER),
    # Present but not verified: no screen lock, PIN nor fingerprint asked.
    "unverified": sign_in("unverified", 0x01 | 0x08, 2, USER),
    # Naming another account than the passkey's.
    "other_user": sign_in("other-user", 0x01 | 0x04 | 0x08, 3, b"someone-else"),
}
json.dump(out, open(OUT, "w"), indent=1)
open(OUT, "a").write("\n")
print("ok")
