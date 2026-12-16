// Evita abrir una consola negra en Windows en las compilaciones de producción.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    nexo_desktop_lib::run()
}
