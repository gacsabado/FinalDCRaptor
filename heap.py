import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

# 1. Dataset Setup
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
    'CSA_Heap_Delta': [5.20, 5.01, 7.93, 5.06, 6.46, 7.23, 5.86, 7.40, 6.38, 2.79],
    'RAPTOR_Heap_Delta': [1.05, 0.08, 0.30, 0.23, 0.61, -1.41, 0.65, 0.43, -0.41, -0.50],
    'CSA_RSS_Delta': [17.64, 20.65, 16.76, 19.11, 4.56, 5.02, 0.09, 0.10, 0.35, 23.51],
    'RAPTOR_RSS_Delta': [1.51, 0.02, 0.00, 0.00, 0.20, -0.27, 0.00, -0.16, -0.16, 0.84]
}

df = pd.DataFrame(data)

# 2. Subplots Setup (layout="constrained" handles title & margin padding)
fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(16, 6.5), layout="constrained")

# --- Scatter Plot 1: Heap Memory Growth ---
ax1.scatter(df['TC_Num'], df['CSA_Heap_Delta'], color='#1f77b4', s=75, label='CSA Heap Growth (MB)', zorder=3)
ax1.scatter(df['TC_Num'], df['RAPTOR_Heap_Delta'], color='#d95f02', s=75, marker='s', label='RAPTOR Heap Growth (MB)', zorder=3)

# Dotted guide lines
ax1.plot(df['TC_Num'], df['CSA_Heap_Delta'], color='#1f77b4', linestyle=':', alpha=0.4, zorder=2)
ax1.plot(df['TC_Num'], df['RAPTOR_Heap_Delta'], color='#d95f02', linestyle=':', alpha=0.4, zorder=2)

ax1.set_title('Heap Memory Growth (After - Before)', fontsize=12, fontweight='bold', pad=12)
ax1.set_ylabel('Memory Growth (MB)', fontsize=11, fontweight='bold')
ax1.set_xlabel('Test Case', fontsize=11, fontweight='bold')
ax1.set_xticks(df['TC_Num'])
ax1.set_xticklabels([f"TC{i}" for i in df['TC_Num']], fontsize=10)
ax1.set_ylim(-3, 10)
ax1.legend(loc='upper right', frameon=True)
ax1.grid(True, linestyle='--', alpha=0.5)

# Value annotations for Heap
for i, txt in enumerate(df['CSA_Heap_Delta']):
    ax1.annotate(f"{txt:.2f}", (df['TC_Num'][i], df['CSA_Heap_Delta'][i]), textcoords="offset points", xytext=(0, 8), ha='center', fontsize=8.5, color='#1f77b4', fontweight='bold')
for i, txt in enumerate(df['RAPTOR_Heap_Delta']):
    ax1.annotate(f"{txt:.2f}", (df['TC_Num'][i], df['RAPTOR_Heap_Delta'][i]), textcoords="offset points", xytext=(0, -14), ha='center', fontsize=8.5, color='#d95f02', fontweight='bold')

# --- Scatter Plot 2: RSS Memory Growth ---
ax2.scatter(df['TC_Num'], df['CSA_RSS_Delta'], color='#1f77b4', s=75, label='CSA RSS Growth (MB)', zorder=3)
ax2.scatter(df['TC_Num'], df['RAPTOR_RSS_Delta'], color='#d95f02', s=75, marker='s', label='RAPTOR RSS Growth (MB)', zorder=3)

# Dotted guide lines
ax2.plot(df['TC_Num'], df['CSA_RSS_Delta'], color='#1f77b4', linestyle=':', alpha=0.4, zorder=2)
ax2.plot(df['TC_Num'], df['RAPTOR_RSS_Delta'], color='#d95f02', linestyle=':', alpha=0.4, zorder=2)

ax2.set_title('RSS Memory Growth (After - Before)', fontsize=12, fontweight='bold', pad=12)
ax2.set_ylabel('Memory Growth (MB)', fontsize=11, fontweight='bold')
ax2.set_xlabel('Test Case', fontsize=11, fontweight='bold')
ax2.set_xticks(df['TC_Num'])
ax2.set_xticklabels([f"TC{i}" for i in df['TC_Num']], fontsize=10)
ax2.set_ylim(-3, 28)
ax2.legend(loc='upper right', frameon=True)
ax2.grid(True, linestyle='--', alpha=0.5)

# Value annotations for RSS
for i, txt in enumerate(df['CSA_RSS_Delta']):
    ax2.annotate(f"{txt:.2f}", (df['TC_Num'][i], df['CSA_RSS_Delta'][i]), textcoords="offset points", xytext=(0, 8), ha='center', fontsize=8.5, color='#1f77b4', fontweight='bold')
for i, txt in enumerate(df['RAPTOR_RSS_Delta']):
    ax2.annotate(f"{txt:.2f}", (df['TC_Num'][i], df['RAPTOR_RSS_Delta'][i]), textcoords="offset points", xytext=(0, -14), ha='center', fontsize=8.5, color='#d95f02', fontweight='bold')

# Main Figure Title
fig.suptitle('Memory Usage Growth Scatter Plot: CSA vs. RAPTOR', fontsize=14, fontweight='bold')

# Save PNG and display plot
plt.savefig('memory_scatter_comparison.png', dpi=300)
plt.show()