# Apartment layout requirements

Apply this rule to every new vendor and every revision of a furnished plan. Read [the circulation and verification guide](docs/PROJECT_GUIDE.md#3-validate-room-use-and-circulation) before placing furniture.

1. Preserve the supplied walls, openings, glazing, services and dimensions. Flag missing measurements and label proposed conversions.
2. Reserve door swings, landings, working space, window access and a continuous route from the entrance through every room to the balcony. Place essential fixtures first. Move, resize within realistic product dimensions or omit optional pieces that obstruct use.
3. Check each furniture front, both sides of double beds, chair movement, storage and appliance openings in the furnished plan and walkthrough. Verify the floor view, apartment view and saved plans agree for every orientation.
4. Rebuild affected exports and images. With Node 24 and viewer dependencies installed, run `npm run check:layouts` from the repository root and complete the walkthrough checks in the guide. A failed check blocks release. Correct the layout and repeat. Do not bypass checks, shrink collision shapes or alter vendor geometry to obtain a pass.
5. Record any unresolved conflicts and unverified dimensions. Review vendor-specific requirements before reusing the demo's clearance targets. Never claim accessibility compliance from these checks alone.

## Surroundings and balcony views

For every new site or surroundings revision, follow the [site verification checklist](docs/PROJECT_GUIDE.md#surroundings-and-balcony-views). Keep OpenStreetMap for the interactive map. For Baku, evaluate a licensed 2GIS building sample against the existing geometry and vendor evidence. Check Google 3D coverage at the exact pin. Use only sources cleared for the intended output. If coverage, rights or accuracy are uncertain, retain the existing OSM-based scene and label simulated views. Verify sightlines and mobile performance before replacing any surroundings.
