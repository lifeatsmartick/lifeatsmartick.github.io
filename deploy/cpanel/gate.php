<?php
/**
 * Gerbang login untuk hosting cPanel (IDCloudHost shared hosting).
 *
 * Semua request diarahkan ke file ini oleh .htaccess. File situs disimpan DI LUAR public_html
 * (SITE_DIR), jadi tidak ada yang bisa membukanya langsung. File baru dikirim setelah orang
 * login dengan akun Google @smartick.id dan login itu diverifikasi di server.
 *
 * Alur login: tombol Google (mode redirect) mengirim ID token ke /__auth/login lewat POST.
 * Token diperiksa ke Google (tokeninfo): client ID, penerbit, domain, email terverifikasi, masa berlaku.
 * Lalu dibuat sesi PHP (cookie HttpOnly, Secure, SameSite=Lax) selama SESSION_HOURS.
 *
 * Tidak ada rahasia di file ini: client ID Google memang publik.
 */

const CLIENT_ID     = '664611921919-urkvj5d2hn1bagrm3mbt9qpdt1pkm6gc.apps.googleusercontent.com';
const DOMAIN        = 'smartick.id';
const SESSION_HOURS = 12;
// Folder isi situs, di luar public_html. Default: ~/smartick-site (public_html ada di ~/public_html).
define('SITE_DIR', getenv('SMK_SITE_DIR') ?: dirname(__DIR__) . '/smartick-site');

const MIME = [
    'html' => 'text/html; charset=utf-8', 'css' => 'text/css; charset=utf-8', 'js' => 'text/javascript; charset=utf-8',
    'json' => 'application/json', 'webmanifest' => 'application/manifest+json', 'txt' => 'text/plain; charset=utf-8',
    'svg' => 'image/svg+xml', 'png' => 'image/png', 'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg', 'gif' => 'image/gif',
    'webp' => 'image/webp', 'ico' => 'image/x-icon', 'woff' => 'font/woff', 'woff2' => 'font/woff2', 'ttf' => 'font/ttf',
    'pdf' => 'application/pdf',
];

// ─── header keamanan untuk semua respons ───
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: strict-origin-when-cross-origin');
header('X-Frame-Options: SAMEORIGIN');
header('X-Robots-Tag: noindex, nofollow');
header('Strict-Transport-Security: max-age=31536000');

session_set_cookie_params([
    'lifetime' => SESSION_HOURS * 3600, 'path' => '/', 'secure' => true, 'httponly' => true, 'samesite' => 'Lax',
]);
session_name('smk_sess');
session_start();

$path = rawurldecode(parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/');

if ($path === '/__auth/login') { handle_login(); exit; }
if ($path === '/__auth/logout') { $_SESSION = []; session_destroy(); redirect('/__auth/login'); }

if (!signed_in()) {
    redirect('/__auth/login?next=' . rawurlencode($_SERVER['REQUEST_URI'] ?? '/'));
}
serve_file($path);


function signed_in(): bool {
    return !empty($_SESSION['email']) && ($_SESSION['until'] ?? 0) > time();
}

function redirect(string $to): void {
    header('Location: ' . $to, true, 302);
    exit;
}

/** Hanya path lokal yang boleh jadi tujuan setelah login (cegah open redirect). */
function safe_next(?string $next): string {
    $next = (string) $next;
    return (preg_match('#^/(?!/)[^\\\\]*$#', $next) && strpos($next, '/__auth/') !== 0) ? $next : '/';
}

function handle_login(): void {
    if ($_SERVER['REQUEST_METHOD'] === 'POST') {
        // Google mengirim g_csrf_token di cookie dan di form; keduanya harus sama (double-submit).
        $csrfCookie = $_COOKIE['g_csrf_token'] ?? '';
        $csrfPost   = $_POST['g_csrf_token'] ?? '';
        if ($csrfCookie === '' || !hash_equals($csrfCookie, $csrfPost)) { login_page('Permintaan login tidak valid. Coba lagi.'); return; }
        $claims = verify_token($_POST['credential'] ?? '');
        if (is_string($claims)) { login_page($claims); return; }
        session_regenerate_id(true);
        $_SESSION['email'] = strtolower($claims['email']);
        $_SESSION['name']  = $claims['name'] ?? $claims['email'];
        $_SESSION['until'] = time() + SESSION_HOURS * 3600;
        redirect(safe_next($_COOKIE['smk_next'] ?? '/'));
    }
    if (signed_in()) redirect(safe_next($_GET['next'] ?? '/'));
    setcookie('smk_next', safe_next($_GET['next'] ?? '/'), ['expires' => time() + 900, 'path' => '/__auth/', 'secure' => true, 'httponly' => true, 'samesite' => 'Lax']);
    login_page('');
}

/** @return array|string klaim token, atau pesan kesalahan */
function verify_token(string $token) {
    if ($token === '') return 'Login belum selesai. Coba lagi.';
    $ctx = stream_context_create(['http' => ['timeout' => 8, 'ignore_errors' => true]]);
    $raw = @file_get_contents('https://oauth2.googleapis.com/tokeninfo?id_token=' . rawurlencode($token), false, $ctx);
    $c = $raw ? json_decode($raw, true) : null;
    if (!is_array($c) || isset($c['error_description']) || isset($c['error'])) return 'Login tidak bisa diverifikasi. Coba lagi.';
    if (($c['aud'] ?? '') !== CLIENT_ID) return 'Token login tidak dikenali.';
    if (!in_array($c['iss'] ?? '', ['accounts.google.com', 'https://accounts.google.com'], true)) return 'Token login tidak dikenali.';
    $email = strtolower($c['email'] ?? '');
    if (($c['hd'] ?? '') !== DOMAIN || (string) ($c['email_verified'] ?? '') !== 'true' || !preg_match('/@smartick\.id$/', $email)) {
        return 'Akun ' . htmlspecialchars($email ?: 'ini') . ' tidak bisa dipakai. Masuk dengan akun Google @smartick.id.';
    }
    if ((int) ($c['exp'] ?? 0) <= time()) return 'Sesi login sudah berakhir. Coba lagi.';
    return $c;
}

function login_page(string $error): void {
    header('Content-Type: text/html; charset=utf-8');
    header('Cache-Control: no-store');
    $err = $error ? '<p class="err" role="alert">' . $error . '</p>' : '';
    $client = htmlspecialchars(CLIENT_ID);
    echo <<<HTML
<!DOCTYPE html>
<html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>Masuk · Life at Smartick Indonesia</title>
<style>
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#3BA7F1;font-family:Raleway,system-ui,sans-serif;padding:20px;box-sizing:border-box}
.card{background:#fff;border-radius:20px;padding:40px;max-width:380px;width:100%;text-align:center;box-shadow:0 20px 50px rgba(0,0,0,.18)}
h1{font-size:20px;color:#2B3A46;margin:0 0 6px}p{font-size:13px;color:#8A9BA8;margin:0 0 20px;line-height:1.5}
.err{color:#F33D4B;font-weight:600;margin:14px 0 0}#g{display:flex;justify-content:center;min-height:44px}
</style></head><body><main class="card">
<h1>Life at Smartick Indonesia</h1><p>Masuk dengan akun Google @smartick.id kamu.</p>
<div id="g_id_onload" data-client_id="{$client}" data-ux_mode="redirect" data-login_uri="/__auth/login" data-hd="smartick.id" data-auto_prompt="false"></div>
<div id="g"><div class="g_id_signin" data-type="standard" data-shape="pill" data-size="large" data-text="signin_with"></div></div>
{$err}
</main><script src="https://accounts.google.com/gsi/client" async></script></body></html>
HTML;
}

function serve_file(string $path): void {
    $base = realpath(SITE_DIR);
    if ($base === false) { http_response_code(500); echo 'Folder situs belum ada di server.'; exit; }
    if (substr($path, -1) === '/') $path .= 'index.html';
    $file = realpath($base . $path);
    if ($file !== false && is_dir($file)) {
        // /cuti → /cuti/ supaya link relatif di halaman tetap benar
        redirect(rtrim($path, '/') . '/');
    }
    // tolak apa pun di luar SITE_DIR (mis. ../) dan file tersembunyi
    if ($file === false || strpos($file, $base . DIRECTORY_SEPARATOR) !== 0 || preg_match('#/\.#', substr($file, strlen($base)))) {
        http_response_code(404);
        header('Content-Type: text/plain; charset=utf-8');
        echo 'Halaman tidak ditemukan.';
        exit;
    }
    $ext = strtolower(pathinfo($file, PATHINFO_EXTENSION));
    header('Content-Type: ' . (MIME[$ext] ?? 'application/octet-stream'));
    header('Content-Length: ' . filesize($file));
    // konten internal: jangan disimpan di cache bersama/proxy
    header('Cache-Control: ' . ($ext === 'html' ? 'private, no-cache' : 'private, max-age=3600'));
    readfile($file);
    exit;
}
