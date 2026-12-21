---
name: robotics-3d
description: Designs parametric 3D-printable mechanical parts in OpenSCAD/CAD and writes clean, safe, hardware-ready robotics code.
---

# Robotics & 3D Printing Rules

## 1. Mechanical Design & OpenSCAD
- **100% parametric:** Put every key dimension, clearance, wall thickness, and fastener size in named variables at the top of the file (e.g., `bolt_d = 3.2; // M3 clearance`).
- **Real-world tolerances:** Include printer-friendly clearances by default:
  - Sliding/clearance fit: `+0.3mm` to `+0.5mm`
  - Tight press fit: `+0.1mm` to `+0.2mm`
  - Minimum structural wall thickness: `>= 2.0mm` (or multiples of `0.4mm` nozzle width)
- **Printability first:** Avoid unnecessary overhangs `> 45°`, add chamfers/fillets to stress points, orient parts for layer-line strength, and clearly note recommended **print orientation, infill %, layer height, and supports**.
- **Clean geometry:** Use `$fn = 64;` (or higher for export) on curved bearing/shaft surfaces, and add slight `0.01mm` overlap on `difference()` cuts to avoid z-fighting / non-manifold meshes.

## 2. Robotics & Embedded Code
- **Hardware config block:** Define all GPIO pins, I2C/SPI addresses, baud rates, and PWM limits as constants at the top of the file.
- **Non-blocking loops:** Prefer `millis()` / timers / async state machines over blocking `delay()` calls.
- **Safety defaults:** Include safe startup states (motors off / servos centered), watchdog or timeout cutoffs for comms loss, and explicit voltage/current warnings (e.g., *do not power servos from MCU 5V pin*).
- **Units in comments:** Always label units (`// mm`, `// deg`, `// rad/s`, `// ms`).

## 3. Verification Checklist
- [ ] All dimensions/pins are parametric at the top of the file.
- [ ] Clearance tolerances and recommended print settings are listed.
- [ ] Code compiles cleanly with zero blocking delays in control loops.
- [ ] Motor/power safety warnings are included where relevant.
