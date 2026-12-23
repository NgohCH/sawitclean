# Clean install checks

Results of installing Kainow on new VMs by following INSTALL.md alone ([runbook](v0.1-runbook.md), Task 13), for rows R-20, R-21 and R-28 of the [v0.1 acceptance record](v0.1-acceptance.md).

**In progress.** The Linux install is not finished, so R-20 stays Not Assessed. The Windows install (R-21) has not started.

## Linux VM, v0.1.0-rc.1

| | |
| --- | --- |
| Dates | From 22 December 2026 |
| VM | Hyper-V, generation 2, 2 virtual CPUs, 4 GB of memory, 80 GB system disk, 100 GB backup disk, Default Switch |
| System | Ubuntu Server 26.04 LTS, Docker Engine and Compose plugin from Docker's repository |
| Release | `v0.1.0-rc.1`, built on the VM |
| Mode | Trial: sign-in codes in the log, reached through an SSH tunnel |
| Still to record | `docker version`, `docker compose version`, the build time |

| Step | Result |
| --- | --- |
| Make the VM and install Ubuntu | Done |
| Docker Engine and Compose | Done, after the VM's internet access was repaired (deviation 1) |
| Get the code, compare the key, verify the tag | Key matches; `Good "git" signature for kainow-release` |
| `.env`, build and start | `api` and `db` healthy, `worker` running, `/health` answers 200 |
| First administrator, organisation | Done |
| Protected key and backup key | Created with the Docker commands |
| First backup by hand | Succeeded, 934.1 KB |
| Restore drill | Passed in 8 seconds, 222 tables match. Source files and sealed values were "Not tested": there were none |
| Storage check from the crontab | Ran |
| Updater | Image built, run by hand with exit code 0, scheduled |
| Trial project | Active |
| A note and a reviewed proposal | Not yet |
| Going live in place | Not yet |
| Low-space check (R-29) | Not yet |

### Deviations

Every place where INSTALL.md was wrong, unclear or missing a step. All are corrected in the guide for rc.2 and need rechecking on the next clean install.

| | What happened | Correction |
| --- | --- | --- |
| 1 | `docker-ce` had no installation candidate. The VM had no outbound IPv4, although SSH from the host worked. The host's networking was restarted; which action cured it was not recorded | Check internet access first, and check the candidate before installing |
| 2 | The password question of the first `sudo` can swallow the next pasted line | Run `sudo true` before pasting a block |
| 3 | The guide had no clock check, though PREFLIGHT.md asks for a right clock. The first look said not synchronised; the time itself was right. A second look is still to be recorded | Clock check added |
| 4 | Ubuntu used 38 GB of the 80 GB disk | Step added to extend it; done on the VM while it ran, now 76 GB |
| 5 | `http://localhost:3000` assumes a browser on the server | SSH tunnel described, with another port if 3000 is taken |
| 6 | The guide said the setup link is in `docker compose logs api`. The invite command prints it | Corrected |
| 7 | The guide said invitation links are in the `api` log. By the code, the worker sends them. Still to be confirmed on the VM | Corrected |
| 8 | `.env.example` had no `KAINOW_BACKUP_DIR` line | Added |
| 9 | "Backups" step 2 and "Protected key" step 1 gave `npm` commands first, which a server without Node.js cannot run | The Docker commands come first |

Found while correcting the guide, not on the VM: `.env.example` described the database memory defaults of an 8 GB server; it now shows the current ones, for 4 GB.
