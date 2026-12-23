
// Sculta patch, appended by scripts/prepare-engine.sh: resample x, y and z curves to their shared key times.
function scultaAlignCurves( curveNodes ) {

	for ( const { curves } of curveNodes.values() ) {

		const axes = [ 'x', 'y', 'z' ].filter( ( axis ) => curves[ axis ] !== undefined );
		const times = [ ...new Set( axes.flatMap( ( axis ) => curves[ axis ].times ) ) ].sort( ( a, b ) => a - b );

		for ( const axis of axes ) {

			const { times: own, values: known } = curves[ axis ];
			if ( own.length === times.length ) continue;

			let i = 0;
			const values = times.map( ( time ) => {

				while ( i < own.length - 2 && own[ i + 1 ] <= time ) i ++;
				const span = own[ i + 1 ] - own[ i ];
				const u = span > 0 ? Math.min( 1, Math.max( 0, ( time - own[ i ] ) / span ) ) : 0;
				return u > 0 ? known[ i ] + ( known[ i + 1 ] - known[ i ] ) * u : known[ i ];

			} );
			curves[ axis ] = { ...curves[ axis ], times, values };

		}

	}

}
