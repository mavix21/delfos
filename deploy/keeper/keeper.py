import os
import signal
import subprocess
from pathlib import Path

import modal

STOP_SECONDS = 20

app = modal.App("delfos-keeper")

image = (
    modal.Image.from_dockerfile(
        Path(__file__).with_name("Dockerfile"),
        context_dir=Path(__file__).parents[2],
        add_python="3.13",
    )
    if modal.is_local()
    else None
)


@app.cls(
    image=image,
    secrets=[modal.Secret.from_name("delfos-keeper")],
    cpu=(0.125, 0.5),
    memory=(256, 1024),
    min_containers=1,
    max_containers=1,
)
class Keeper:
    @modal.enter()
    def start(self):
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
