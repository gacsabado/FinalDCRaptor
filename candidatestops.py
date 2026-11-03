import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

# 1. Dataset
data = {
    'TC_Num': list(range(1, 11)),
    'Scenario': [
        "Toril District Hall to Roxas",
        "Ateneo de Davao Univ to Abreeza Mall",
        "CityMall Northtown to Ateneo de Davao",
        "Ateneo to CityGate Buhangin",
        "Ateneo to SM Lanang",
        "Vista Mall to Roxas Avenue",
        "Savemore Bangkal to Ateneo Matina",
        "City College of Davao to S&R",
        "Jollibee Puan to SM Ecoland",
        "Japanese Tunnel to S&R"
    ],
    'CSA_Origin': [14, 65, 2, 65, 65, 22, 59, 16, 6, 59],
    'RAPTOR_Origin': [14, 65, 2, 65, 65, 22, 59, 16, 6, 59],
    'CSA_Dest': [64, 39, 65, 22, 32, 64, 64, 58, 38, 58],
    'RAPTOR_Dest': [64, 39, 65, 22, 32, 64, 64, 58, 38, 58]
}

df = pd.DataFrame(data)

# 2. Figure setup (layout="constrained" automatically resizes figure margins)
x = np.arange(len(df['TC_Num']))
width = 0.35

fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(16, 6), sharey=True, layout="constrained")

# Subplot 1: Origin Nearby Candidate Stops
ax1.bar(x - width/2, df['CSA_Origin'], width, label='CSA Origin Stops', color='#1f77b4')
ax1.bar(x + width/2, df['RAPTOR_Origin'], width, label='RAPTOR Origin Stops', color='#aec7e8', edgecolor='#1f77b4', hatch='//')
ax1.set_title('Origin Nearby Candidate Stops', fontsize=12, fontweight='bold')
ax1.set_ylabel('Number of Candidate Stops', fontsize=11, fontweight='bold')
ax1.set_xticks(x)
ax1.set_xticklabels([f"TC{i}" for i in df['TC_Num']], fontsize=10)
ax1.legend()
ax1.grid(axis='y', linestyle='--', alpha=0.5)

# Subplot 2: Destination Nearby Candidate Stops
ax2.bar(x - width/2, df['CSA_Dest'], width, label='CSA Destination Stops', color='#ff7f0e')
ax2.bar(x + width/2, df['RAPTOR_Dest'], width, label='RAPTOR Destination Stops', color='#ffbb78', edgecolor='#ff7f0e', hatch='\\\\')
ax2.set_title('Destination Nearby Candidate Stops', fontsize=12, fontweight='bold')
ax2.set_xticks(x)
ax2.set_xticklabels([f"TC{i}" for i in df['TC_Num']], fontsize=10)
ax2.legend()
ax2.grid(axis='y', linestyle='--', alpha=0.5)

# Main Title
fig.suptitle('Comparative Benchmark Results of CSA and RAPTOR: Candidate Stops', fontsize=14, fontweight='bold')

# Save or show plot
plt.savefig('benchmark_subplots.png', dpi=300)
plt.show()