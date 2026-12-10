<?php
// Stockage des fichiers de la Data Room du CRM Netforce, sur l'hébergement o2switch.
// Chaque demande est signée par le serveur du CRM avec le secret partagé (FILES_SECRET dans Vercel = 'secret'
// dans config.php) et expire au bout d'une heure au plus. Les fichiers sont rangés en morceaux, hors du dossier web.
//
// Version 2 : le navigateur peut envoyer et télécharger directement ici avec un lien signé par le CRM
// (gros fichiers jusqu'à 20 Go, sans passer par Vercel). Les origines autorisées sont celles du CRM.
//
// Opérations (paramètres dans l'URL) : op=ping | put | get | has | del | stat | file, id, i, exp, sig
// (file : aussi n = nom, s = taille, d = attachment|inline, t = type, signés eux aussi).

declare(strict_types=1);

const VERSION = 2;
const MAX_CHUNK = 16777216; // 16 Mo par morceau au plus (le CRM règle la taille selon post_max_size)
const MAX_INDEX = 100000;
const DEFAULT_ORIGINS = ['https://crm.netforce-defense.com'];

$configFile = __DIR__ . '/config.php';
$config = is_file($configFile) ? require $configFile : null;

// --- Accès depuis le navigateur (CORS) : seulement les pages du CRM ---
$origins = is_array($config) && isset($config['origins']) && is_array($config['origins']) ? $config['origins'] : DEFAULT_ORIGINS;
$origin = (string)($_SERVER['HTTP_ORIGIN'] ?? '');
if ($origin !== '' && in_array($origin, $origins, true)) {
    header('Access-Control-Allow-Origin: ' . $origin);
    header('Vary: Origin');
    header('Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges, Content-Disposition');
}
if (($_SERVER['REQUEST_METHOD'] ?? '') === 'OPTIONS') {
    header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
    header('Access-Control-Allow-Headers: Content-Type, Range');
    header('Access-Control-Max-Age: 86400');
    http_response_code(204);
    exit;
}

function reply(int $status, array $body): void {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($body, JSON_UNESCAPED_UNICODE);
    exit;
}

/** Taille en octets d'un réglage PHP (« 128M » → 134217728). */
function iniBytes(string $v): int {
    $v = trim($v);
    if ($v === '' || $v === '-1' || $v === '0') return 0;
    $n = (int)$v;
    switch (strtolower(substr($v, -1))) {
        case 'g': return $n * 1073741824;
        case 'm': return $n * 1048576;
        case 'k': return $n * 1024;
    }
    return $n;
}

if (!is_array($config)) reply(500, ['error' => 'config.php manquant à côté de index.php']);
$secret = (string)($config['secret'] ?? '');
if (strlen($secret) < 32) reply(500, ['error' => 'Secret absent ou trop court dans config.php (32 caractères minimum)']);
$dataDir = rtrim((string)($config['data_dir'] ?? (dirname(__DIR__) . '/netforce-dataroom')), '/');

$op = (string)($_GET['op'] ?? '');
$id = (string)($_GET['id'] ?? '');
$i = (string)($_GET['i'] ?? '0');
$exp = (string)($_GET['exp'] ?? '');
$sig = (string)($_GET['sig'] ?? '');
$name = (string)($_GET['n'] ?? '');
$size = (string)($_GET['s'] ?? '');
$disp = (string)($_GET['d'] ?? '');
$type = (string)($_GET['t'] ?? '');

// Signature : HMAC-SHA256(secret, "op\nid\ni\nexp") (+ "\nn\ns\nd\nt" pour file), valable jusqu'à exp, 1 h maximum.
$now = time();
if (!ctype_digit($exp) || (int)$exp < $now || (int)$exp > $now + 3600) reply(401, ['error' => 'Lien expiré']);
$payload = "$op\n$id\n$i\n$exp" . ($op === 'file' ? "\n$name\n$size\n$disp\n$type" : '');
if (!hash_equals(hash_hmac('sha256', $payload, $secret), $sig)) reply(401, ['error' => 'Signature invalide']);

if ($op === 'ping') {
    if (!is_dir($dataDir) && !@mkdir($dataDir, 0700, true)) reply(500, ['error' => 'Impossible de créer le dossier de stockage']);
    if (!is_writable($dataDir)) reply(500, ['error' => 'Dossier de stockage non accessible en écriture']);
    $free = @disk_free_space($dataDir);
    reply(200, [
        'ok' => true,
        'version' => VERSION,
        'free' => $free === false ? null : (int)$free,
        'php' => PHP_VERSION,
        'postMax' => iniBytes((string)ini_get('post_max_size')),
        'origins' => $origins,
    ]);
}

if (!preg_match('/^f_[a-z0-9_]{4,60}$/', $id)) reply(400, ['error' => 'Identifiant invalide']);
if (!ctype_digit($i) || (int)$i >= MAX_INDEX + ($op === 'file' ? 1 : 0)) reply(400, ['error' => 'Numéro de morceau invalide']);
$dir = $dataDir . '/' . $id;
$path = $dir . '/' . (int)$i . '.bin';

switch ($op) {
    case 'put':
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') reply(405, ['error' => 'POST attendu']);
        if (!is_dir($dir) && !@mkdir($dir, 0700, true)) reply(500, ['error' => 'Impossible de créer le dossier']);
        $tmp = $path . '.' . bin2hex(random_bytes(6)) . '.tmp';
        // Copie en flux (pas tout le morceau en mémoire), limitée à MAX_CHUNK + 1 octet pour détecter un morceau trop gros.
        $in = fopen('php://input', 'rb');
        $out = $in ? @fopen($tmp, 'wb') : false;
        $n = ($in && $out) ? stream_copy_to_stream($in, $out, MAX_CHUNK + 1) : false;
        if ($in) fclose($in);
        if ($out) fclose($out);
        if ($n === false) {
            $why = str_replace($dataDir, '…', (string)(error_get_last()['message'] ?? 'raison inconnue'));
            @unlink($tmp);
            $quota = stripos($why, 'quota') !== false || stripos($why, 'No space') !== false;
            reply(500, ['error' => ($quota ? 'Espace o2switch plein (quota du compte atteint)' : 'Écriture impossible sur o2switch') . ' : ' . $why]);
        }
        if ($n === 0) { @unlink($tmp); reply(400, ['error' => 'Morceau vide (taille au-delà de post_max_size ?)']); }
        if ($n > MAX_CHUNK) { @unlink($tmp); reply(413, ['error' => 'Morceau trop gros']); }
        clearstatcache();
        if (filesize($tmp) !== $n || !rename($tmp, $path)) {
            $why = str_replace($dataDir, '…', (string)(error_get_last()['message'] ?? 'disque plein ?'));
            @unlink($tmp);
            reply(500, ['error' => 'Écriture impossible sur o2switch : ' . $why]);
        }
        reply(200, ['ok' => true, 'size' => $n, 'sha256' => hash_file('sha256', $path)]);

    case 'get':
        if (!is_file($path)) reply(404, ['error' => 'Morceau introuvable']);
        http_response_code(200);
        header('Content-Type: application/octet-stream');
        header('Content-Length: ' . filesize($path));
        header('Cache-Control: no-store');
        readfile($path);
        exit;

    case 'has':
        reply(200, ['exists' => is_file($path), 'size' => is_file($path) ? filesize($path) : 0]);

    case 'stat':
        // Morceaux présents à la suite (0, 1, 2…) et leur taille totale : vérification de fin d'envoi.
        $count = 0;
        $bytes = 0;
        while ($count < MAX_INDEX && is_file($dir . '/' . $count . '.bin')) {
            $bytes += filesize($dir . '/' . $count . '.bin');
            $count++;
        }
        reply(200, ['count' => $count, 'bytes' => $bytes]);

    case 'file':
        // Le fichier entier (ou la plage demandée), reconstitué à la volée à partir de ses i morceaux.
        $count = (int)$i;
        if ($count < 1) reply(400, ['error' => 'Nombre de morceaux invalide']);
        $sizes = [];
        for ($k = 0; $k < $count; $k++) {
            $f = $dir . '/' . $k . '.bin';
            if (!is_file($f)) reply(404, ['error' => 'Fichier incomplet sur o2switch']);
            $sizes[] = filesize($f);
        }
        $total = min(ctype_digit($size) ? (int)$size : array_sum($sizes), array_sum($sizes));
        $start = 0;
        $end = $total - 1;
        $status = 200;
        $range = (string)($_SERVER['HTTP_RANGE'] ?? '');
        if ($total > 0 && preg_match('/^bytes=(\d*)-(\d*)$/', trim($range), $m) && ($m[1] !== '' || $m[2] !== '')) {
            if ($m[1] === '') {
                $start = max(0, $total - (int)$m[2]);
            } else {
                $start = (int)$m[1];
                if ($m[2] !== '') $end = min((int)$m[2], $total - 1);
            }
            if ($start >= $total || $end < $start) {
                header("Content-Range: bytes */$total");
                reply(416, ['error' => 'Plage invalide']);
            }
            $status = 206;
        }
        @set_time_limit(0);
        while (ob_get_level() > 0) ob_end_clean();
        http_response_code($status);
        header('Content-Type: ' . (preg_match('#^[\w.+-]+/[\w.+-]+$#', $type) ? $type : 'application/octet-stream'));
        header('Accept-Ranges: bytes');
        header('Cache-Control: private, no-store');
        header('X-Content-Type-Options: nosniff');
        $clean = preg_replace('/[\x00-\x1f"\\\\]/', '_', $name !== '' ? $name : 'fichier');
        // Nom de secours sans accents (« Vidéo » → « Video ») pour les navigateurs qui ignorent filename*.
        $ascii = $clean;
        if (class_exists('Normalizer')) $ascii = preg_replace('/\p{Mn}/u', '', (string)Normalizer::normalize($ascii, Normalizer::FORM_D));
        $ascii = preg_replace('/[^\x20-\x7e]/u', '_', (string)$ascii) ?? 'fichier';
        header('Content-Disposition: ' . ($disp === 'inline' ? 'inline' : 'attachment') . '; filename="' . $ascii . '"; filename*=UTF-8\'\'' . rawurlencode($clean));
        if ($total === 0) { header('Content-Length: 0'); exit; }
        if ($status === 206) header("Content-Range: bytes $start-$end/$total");
        header('Content-Length: ' . ($end - $start + 1));
        // Envoi morceau par morceau, en blocs de 1 Mo.
        $pos = 0;
        for ($k = 0; $k < $count && $pos <= $end; $k++) {
            $len = $sizes[$k];
            $from = max($start, $pos);
            $to = min($end, $pos + $len - 1);
            if ($from <= $to) {
                $fh = fopen($dir . '/' . $k . '.bin', 'rb');
                fseek($fh, $from - $pos);
                $left = $to - $from + 1;
                while ($left > 0 && !feof($fh)) {
                    $buf = fread($fh, (int)min(1048576, $left));
                    if ($buf === false || $buf === '') break;
                    echo $buf;
                    $left -= strlen($buf);
                    flush();
                    if (connection_aborted()) { fclose($fh); exit; }
                }
                fclose($fh);
            }
            $pos += $len;
        }
        exit;

    case 'del':
        if (is_dir($dir)) {
            foreach (glob($dir . '/*') ?: [] as $f) @unlink($f);
            @rmdir($dir);
        }
        reply(200, ['ok' => true]);

    default:
        reply(400, ['error' => 'Opération inconnue']);
}
