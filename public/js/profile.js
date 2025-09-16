document.addEventListener("DOMContentLoaded", async () => {
    const token = getCookie("token");
    if (!token) {
        window.location.href = "/";
        return;
    }

    try {
        const response = await fetch("/api/player", {
            headers: {
                Authorization: "Bearer " + token
            }
        });

        if (!response.ok) throw new Error("Failed to load profile");

        const data = await response.json();

        // Basic info
        document.getElementById("player-email").textContent = data.email || "N/A";
        document.getElementById("player-lang").textContent = data.progress?.language || "Not Selected";

        // Progress based on tier/difficulty (overall progress, not in-round indexes)
        const currentTier = data.progress?.tier ?? 0;
        const currentDiff = data.progress?.diff ?? 0;

        // Show in human-readable format
        if(currentTier == 0) {
            document.getElementById("player-tier").textContent = "Basic";
        } else if(currentTier == 1) {
            document.getElementById("player-tier").textContent = "Intermediate";
        } else if(currentTier == 2) {
            document.getElementById("player-tier").textContent = "Advanced";
        }

        if(currentDiff == 0) {
            document.getElementById("player-diff").textContent = "Easy";
        } else if(currentDiff == 1) {
            document.getElementById("player-diff").textContent = "Medium";
        } else if(currentDiff == 2) {
            document.getElementById("player-diff").textContent = "Hard";
        }

    } catch (error) {
        console.error(error);
        alert("Failed to load profile data");
    }
});
