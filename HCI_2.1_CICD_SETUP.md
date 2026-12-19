# HCI 2.1 Training Module — CI/CD Setup

This adds a separate GitHub Actions deployment for `hci-3d-model-main/HCI_2.1`. It leaves the existing viewer/backend workflow unchanged.

## What triggers deployment

- Pull requests to `main` that change HCI 2.1: syntax validation and source-archive verification only.
- Every push/merge to `main`: validation, packaging, transfer, deployment, service restart, and API health check. This keeps the training deployment aligned with every main-branch update, as requested.
- Manual `workflow_dispatch` from `main`: deployment of the current `main` version.

Frontend/backend-only changes also restart the training service because the trigger is every push to `main`.

## Files in this package

Copy these two files into the repository at the exact paths shown:

- `.github/workflows/training-deploy.yml`
- `hci-3d-model-main/ops/hci-training-deploy.sh`

The uploaded `HCI_2.1.zip` should be overlaid into `hci-3d-model-main/` so it replaces `hci-3d-model-main/HCI_2.1/`.

## 1. Update the local repository

Run from PowerShell. Change the ZIP path if it is in another folder.

```powershell
$repo = (git rev-parse --show-toplevel).Trim()
$sourceZip = "$env:USERPROFILE\Downloads\HCI_2.1.zip"
$patchZip = "$env:USERPROFILE\Downloads\hci21-cicd-patch.zip"

Set-Location $repo
git switch main
git pull --ff-only origin main
git switch -c feature/hci21-training-cicd

# Update the HCI_2.1 code under the correct parent directory.
Expand-Archive -LiteralPath $sourceZip -DestinationPath (Join-Path $repo 'hci-3d-model-main') -Force

# Overlay the CI/CD workflow and server deploy script.
Expand-Archive -LiteralPath $patchZip -DestinationPath $repo -Force

git status --short
```

Review `git status` before staging. The source ZIP has no model checkpoint or dataset, so it must not be extracted over `/var/lib/hci-training` or the live VPS directory.

## 2. Commit on the feature branch and open a PR

```powershell
Set-Location $repo
git add hci-3d-model-main/HCI_2.1 .github/workflows/training-deploy.yml hci-3d-model-main/ops/hci-training-deploy.sh
git status --short
git commit -m "ci: add HCI 2.1 training deployment"
git push -u origin feature/hci21-training-cicd
```

Open a Pull Request from `feature/hci21-training-cicd` into `main`. Confirm the `HCI 2.1 Training Module CI/CD / Validate and package HCI 2.1` check passes. The PR does not deploy.

## 3. Prepare the existing Ubuntu server once

The script is written for the existing installation paths:

- App: `/opt/hci-training-repo/hci-3d-model-main/HCI_2.1`
- Persistent data/models: `/var/lib/hci-training`
- Python venv: `/opt/hci-training-venv`
- systemd service: `hci-training`
- Restricted deploy account: `hci-deploy`

First confirm those paths and account exist:

```bash
id hci-deploy
ls -ld /opt/hci-training-repo/hci-3d-model-main/HCI_2.1
ls -ld /var/lib/hci-training /var/lib/hci-training/gdrive_dataset
ls -l /opt/hci-training-venv/bin/python
systemctl status hci-training --no-pager
```

If these checks match the current server, install the deploy script from Windows PowerShell (run from the repository root):

```powershell
$deployScript = Join-Path $repo 'hci-3d-model-main\ops\hci-training-deploy.sh'
scp $deployScript root@103.212.137.8:/tmp/hci-training-deploy.sh
```

Then SSH to the server as root and run:

```bash
apt-get update
apt-get install -y rsync curl

install -o root -g root -m 0755 /tmp/hci-training-deploy.sh /usr/local/sbin/hci-training-deploy.sh
install -d -o hci-deploy -g hci-deploy -m 0700 /home/hci-deploy/training-incoming
install -d -o root -g root -m 0700 /var/backups/hci-training-cicd

cat > /etc/sudoers.d/hci-training-deploy <<'EOF'
hci-deploy ALL=(root) NOPASSWD: /usr/local/sbin/hci-training-deploy.sh *
EOF
chmod 0440 /etc/sudoers.d/hci-training-deploy
visudo -cf /etc/sudoers.d/hci-training-deploy
```

The script must remain root-owned and not writable by `hci-deploy`. It validates the commit SHA and archive paths before deploying.

## 4. GitHub Actions secrets

The new workflow reuses the five secrets already configured for the viewer/backend deployment. In GitHub, open **Settings → Secrets and variables → Actions** and confirm these exist (repository-level or available to the `production` environment):

- `DEPLOY_HOST` = `103.212.137.8`
- `DEPLOY_PORT` = `22`
- `DEPLOY_USER` = `hci-deploy`
- `DEPLOY_SSH_KEY` = private key belonging to `/home/hci-deploy/.ssh/authorized_keys`
- `DEPLOY_KNOWN_HOSTS` = verified SSH host-key entry for `103.212.137.8`

No new GitHub secret is required. Do not store the model weights or dataset in GitHub Actions secrets/artifacts.

## 5. Merge and verify

After the PR checks pass and the server deploy script is installed, merge the PR into `main`. GitHub Actions will run the training deployment because every push to `main` triggers this workflow.

Open **GitHub → Actions → HCI 2.1 Training Module CI/CD** and inspect both jobs. The deploy job should finish with `HCI 2.1 deployment successful`.

The server-side health check calls:

```bash
curl -fsS http://127.0.0.1:8000/api/production/health
```

To inspect the service manually:

```bash
systemctl status hci-training --no-pager
journalctl -u hci-training -n 100 --no-pager
```

## Preservation and model note

The deploy script replaces only `/opt/hci-training-repo/hci-3d-model-main/HCI_2.1`. It does not sync or delete the sibling dataset, training runs, model files, `/var/lib/hci-training`, or the Python virtual environment. It excludes `torch` from dependency installation and verifies the installed PyTorch version is unchanged.

The health check accepts `status=degraded` when the application starts but has no active HCI 2.1 checkpoint; it still requires version `2.1` and the persistent dataset/output directories to exist. The previously reported missing `best_hci21.pt` must be supplied separately at `/var/lib/hci-training/models/best_hci21.pt` (the existing `best_hci21.pt` symlink points there). CI/CD cannot manufacture model weights.

## Manual deployment

To deploy without a code push, use **Actions → HCI 2.1 Training Module CI/CD → Run workflow**, selecting `main`. This rebuilds the source archive from the current `main` and deploys it.
