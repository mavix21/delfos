import os
import signal
import subprocess
from pathlib import Path

import modal

STOP_SECONDS = 20
SIGNERS = {
    "delfos-testnet-house": "HOUSE_SECRET",
    "delfos-testnet-deployer": "PAYER_SECRET",
}


def keeper_image():
    root = Path(__file__).resolve().parents[2]

    return modal.Image.from_dockerfile(
        root / "deploy/keeper/Dockerfile",
        context_dir=root,
        ignore=modal.FilePatternMatcher.from_file(root / ".dockerignore"),
        add_python="3.13",
    )


app = modal.App("delfos-keeper")


@app.cls(
    image=keeper_image() if modal.is_local() else None,
    secrets=[modal.Secret.from_name("delfos-keeper")],
    cpu=(0.125, 0.5),
    memory=(256, 1024),
    min_containers=1,
    max_containers=1,
)
class Keeper:
    @modal.enter()
    def start(self):
        for alias, secret in SIGNERS.items():
            subprocess.run(
                ["stellar", "keys", "add", "--overwrite", alias],
                env={**os.environ, "STELLAR_SECRET_KEY": os.environ.pop(secret)},
                check=True,
            )

        self.jobs = subprocess.Popen(
            ["bash", "deploy/keeper/start.sh"],
            cwd="/delfos",
            start_new_session=True,
        )

    @modal.exit()
    def stop(self):
        os.killpg(self.jobs.pid, signal.SIGTERM)
        self.jobs.wait(STOP_SECONDS)

    @modal.method()
    def is_running(self):
        return self.jobs.poll() is None
