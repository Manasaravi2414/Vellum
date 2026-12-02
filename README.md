# 📖 Vellum — Offline-First 3D Flipbook & Document Reader

[![Live Demo](https://img.shields.io/badge/Live%20Demo-GitHub%20Pages-b55a14?style=for-the-badge)](https://manasaravi2414.github.io/vellum/)
[![HTML5](https://img.shields.io/badge/HTML5-E34F26?style=for-the-badge&logo=html5&logoColor=white)]()
[![CSS3](https://img.shields.io/badge/CSS3-1572B6?style=for-the-badge&logo=css3&logoColor=white)]()
[![JavaScript](https://img.shields.io/badge/JavaScript-ES6+-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black)]()

**Vellum** is a zero-backend, offline-first personal PDF library and interactive 3D flipbook reader built to replicate the tactile feel of reading a physical book in the browser. Unlike standard browser PDF viewers that lose your place on refresh, Vellum persists multi-megabyte PDF files, rendered cover thumbnails, reading streaks, and annotated bookmarks permanently on your device using **IndexedDB** and **LocalStorage**.

🔗 **Live Website:** [https://manasaravi2414.github.io/vellum/](https://manasaravi2414.github.io/vellum/)

---

## ✨ Key Features

### 📚 Tactile Reading Modes & Gesture Physics
* **3D Hardcover Page-Flip:** Interactive 3D perspective page turns (`rotateY`) with inner spine shading, synthesized Web Audio paper-rustle sound effects, and adaptive single-page spread on mobile screens.
* **Horizontal Slide Carousel:** Smooth single-page horizontal transitions with real-time pointer drag and touch swipe tracking.
* **Continuous Up-Down Scroll:** Vertical scrolling reader powered by `IntersectionObserver` for automatic page progress tracking.
* **Multiple Navigation Controls:** Supports mouse drag, touch swipes, floating edge arrow buttons, keyboard shortcuts (`←`, `→`, `Space`), and a bottom progress scrubber.

### 💾 Offline-First Client Storage (`IndexedDB` + `LocalStorage`)
* **Permanent PDF Vault:** Upload PDFs once—raw binary `ArrayBuffer` files and first-page cover thumbnails are stored locally in **IndexedDB** so books reload instantaneously across browser restarts and offline sessions.
* **Multi-Profile Accounts & Shelf Filters:** Supports local accounts and Guest mode with library filtering across *All Books*, *Currently Reading*, *Previous / Finished*, and *Not Started*.
* **Notes & Backup Portability:** Export all bookmarked pages and personal notes to **Markdown (`.md`)**, or export/import full library progress backups via **JSON**.

### 🎨 Adaptive Themes & Hands-Free Tools
* **6 Curated Reading Themes:** Instant CSS variable transitions across **Light**, **Cream (Sepia)**, **Sage**, **Dusk**, **Dark**, and **OLED Black**—including smart canvas color inversion (`invert` + `hue-rotate`) for comfortable night reading.
* **Built-In Audiobook Mode (TTS):** Extracts page text via `PDF.js` and reads aloud offline using the **Web Speech API** with adjustable playback speed (`0.85x`–`1.5x`) and automatic page advancement.
* **Auto-Read & Auto-Scroll Timer:** Configurable timed page turns (`6s`–`35s`) or continuous smooth scrolling with **Screen Wake Lock API** support so mobile screens stay awake while reading.
* **In-Book Search & Table of Contents:** Instant full-text keyword search with context snippets and clickable PDF outline navigation.
* **Habit Tracking:** Tracks daily reading goals, consecutive day streaks, and a 30-day activity heatmap.

---

## 🏗️ Project Architecture

```text
vellum/
├── index.html   # SPA view structure (Auth, Library Shelf, Profile Analytics, Fullscreen Reader)
├── style.css    # 6 color themes, CSS 3D perspective transforms, responsive mobile layout
├── db.js        # Asynchronous IndexedDB binary vault + LocalStorage user/bookmark state layer
└── app.js       # PDF.js canvas renderer, Pointer Events gesture engine, TTS, Search & Timers
