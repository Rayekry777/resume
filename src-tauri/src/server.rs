use tauri::AppHandle;
use tiny_http::{Header, Method, Request, Response, Server};

const HOST: &str = "127.0.0.1:4173";
const POLICY: &str = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' blob: data: https://api.github.com/repos/Rayekry777/resume/releases/latest; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'";

// The loopback listener serves bundled website files only. It never handles user data.
fn resource<'a>(host: Option<&str>, method: &Method, url: &'a str) -> Result<&'a str, u16> {
    if host != Some(HOST) {
        return Err(403);
    }
    if method != &Method::Get && method != &Method::Head {
        return Err(405);
    }
    let path = url.split('?').next().unwrap_or("");
    if path == "/" {
        return Ok("index.html");
    }
    let name = path.strip_prefix('/').ok_or(404u16)?;
    if name.starts_with('/')
        || name.contains("..")
        || name.contains(['\\', '%'])
        || !name.contains('.')
    {
        return Err(404);
    }
    Ok(name)
}
fn handle(req: Request, app: &AppHandle) {
    let host = req
        .headers()
        .iter()
        .find(|h| h.field.equiv("Host"))
        .map(|h| h.value.as_str());
    let name = match resource(host, req.method(), req.url()) {
        Ok(name) => name,
        Err(status) => {
            let _ = req.respond(Response::empty(status));
            return;
        }
    };
    let Some(asset) = app.asset_resolver().get(name.to_owned()) else {
        let _ = req.respond(Response::empty(404));
        return;
    };
    let mime = mime_guess::from_path(name)
        .first_or_octet_stream()
        .to_string();
    let mut response = Response::from_data(asset.bytes().to_vec());
    for (key, value) in [
        ("Content-Type", mime.as_str()),
        ("Cache-Control", "no-store"),
        ("Referrer-Policy", "no-referrer"),
        ("X-Content-Type-Options", "nosniff"),
        ("Content-Security-Policy", POLICY),
    ] {
        response.add_header(Header::from_bytes(key, value).unwrap());
    }
    let _ = req.respond(response);
}

pub fn start(app: AppHandle) -> Result<(), String> {
    let server = Server::http(HOST)
        .map_err(|_| "无法使用 127.0.0.1:4173。请关闭占用该端口的程序，再重试。")?;
    std::thread::spawn(move || {
        for request in server.incoming_requests() {
            handle(request, &app);
        }
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn serves_only_static_paths() {
        assert_eq!(resource(Some(HOST), &Method::Get, "/"), Ok("index.html"));
        assert_eq!(
            resource(Some(HOST), &Method::Get, "/assets/app.js?cache"),
            Ok("assets/app.js")
        );
        for invalid in [
            "/data",
            "/../private.json",
            "//other.js",
            "/%2e%2e/file.txt",
        ] {
            assert_eq!(resource(Some(HOST), &Method::Get, invalid), Err(404));
        }
    }
    #[test]
    fn rejects_foreign_hosts_and_writes() {
        assert_eq!(
            resource(Some("localhost:4173"), &Method::Get, "/"),
            Err(403)
        );
        for method in [Method::Post, Method::Put, Method::Delete, Method::Options] {
            assert_eq!(resource(Some(HOST), &method, "/index.html"), Err(405));
        }
    }
}
