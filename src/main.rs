//! Desktop-Programm: startet nur die Bibliothek (gemeinsam mit iPadOS und Android, siehe lib.rs).

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    c_connect_lib::run()
}
